// Ciclo de vida de incidencias: crear, listar, actualizar, estado, materiales, completar, PDF y borrar
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, consultar
} from "./helpers/bd.js";
import { como, lista, descargar, esPDF } from "./helpers/peticiones.js";

let A, B, adminA, tecnicoA, clienteA, otroClienteA, tecnicoB;

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");
  adminA = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  otroClienteA = await crearUsuario("cliente");
  tecnicoB = await crearUsuario("tecnico");
  for (const u of [adminA, tecnicoA, clienteA, otroClienteA]) await asignarPlanta(u.id, A);
  await asignarPlanta(tecnicoB.id, B);
});
after(cerrarBD);

describe("Crear incidencias", () => {
  it("el cliente reporta una incidencia en su planta (201, pendiente, a su nombre)", async () => {
    const r = await como(clienteA).post("/api/incidencias", { plantId: A, titulo: "Fuga", descripcion: "Pierde agua" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.incidencia.estado, "pendiente");
    assert.equal(r.body.incidencia.userId, clienteA.id);
  });

  it("faltan campos obligatorios → 400", async () => {
    const r = await como(tecnicoA).post("/api/incidencias", { plantId: A, titulo: "Sin descripción" });
    assert.equal(r.status, 400);
  });

  it("en una planta ajena → 403", async () => {
    const r = await como(tecnicoA).post("/api/incidencias", { plantId: B, titulo: "X", descripcion: "Y" });
    assert.equal(r.status, 403);
  });

  it("estado inválido → 400 (no 500)", async () => {
    const r = await como(tecnicoA).post("/api/incidencias", { plantId: A, titulo: "X", descripcion: "Y", estado: "inventado" });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
});

describe("Listados y filtros", () => {
  let propia, ajena;
  before(async () => {
    propia = await crearIncidencia(A, clienteA.id, "Del cliente");
    ajena = await crearIncidencia(A, otroClienteA.id, "De otro cliente");
    await crearIncidencia(B, tecnicoB.id, "De la planta B");
  });

  it("el técnico ve todas las de su planta y ninguna de otra", async () => {
    const r = await como(tecnicoA).get("/api/incidencias?limite=100");
    assert.equal(r.status, 200);
    const filas = lista(r.body);
    assert.ok(filas.length >= 2);
    assert.ok(filas.every((i) => Number(i.plantId) === A));
  });

  it("el cliente solo ve las que él reportó (listado, por planta y por estado)", async () => {
    for (const url of ["/api/incidencias?limite=100", `/api/incidencias/planta/${A}`, "/api/incidencias/estado/pendiente"]) {
      const r = await como(clienteA).get(url);
      assert.equal(r.status, 200, url);
      const filas = lista(r.body);
      assert.ok(filas.length >= 1, url);
      assert.ok(filas.every((i) => i.userId === clienteA.id), url);
    }
  });

  it("el cliente no abre ni descarga el PDF de una incidencia de otro cliente", async () => {
    assert.equal((await como(clienteA).get(`/api/incidencias/${ajena}`)).status, 403);
    assert.equal((await como(clienteA).get(`/api/incidencias/${ajena}/completa`)).status, 403);
    assert.equal((await descargar(clienteA, `/api/incidencias/${ajena}/reporte-pdf`)).status, 403);
  });

  it("el cliente sí descarga el PDF de su propia incidencia", async () => {
    esPDF(await descargar(clienteA, `/api/incidencias/${propia}/reporte-pdf`));
  });

  it("paginación: limite y pagina se respetan; valores basura no rompen", async () => {
    const p1 = await como(tecnicoA).get("/api/incidencias?limite=1&pagina=1");
    const p2 = await como(tecnicoA).get("/api/incidencias?limite=1&pagina=2");
    assert.equal(lista(p1.body).length, 1);
    assert.equal(lista(p2.body).length, 1);
    assert.notEqual(lista(p1.body)[0].id, lista(p2.body)[0].id);
    const basura = await como(tecnicoA).get("/api/incidencias?limite=abc&pagina=-5");
    assert.equal(basura.status, 200, JSON.stringify(basura.body));
  });

  it("resumen del dashboard responde 200", async () => {
    const r = await como(tecnicoA).get("/api/incidencias/resumen/dashboard");
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

describe("Actualizar y cambiar estado", () => {
  let id;
  before(async () => { id = await crearIncidencia(A, clienteA.id, "Para editar"); });

  it("el técnico edita título y descripción", async () => {
    const r = await como(tecnicoA).put(`/api/incidencias/${id}`, { titulo: "Editada", descripcion: "Nueva" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.incidencia.titulo, "Editada");
  });

  it("sin campos válidos → 400 (no 500)", async () => {
    const r = await como(tecnicoA).put(`/api/incidencias/${id}`, { plantId: B });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT plantId FROM incidencias WHERE id = ?", [id]);
    assert.equal(fila.plantId, A);
  });

  it("el cliente no puede editar ni cambiar estado (403)", async () => {
    assert.equal((await como(clienteA).put(`/api/incidencias/${id}`, { titulo: "X" })).status, 403);
    assert.equal((await como(clienteA).patch(`/api/incidencias/${id}/estado`, { estado: "resuelto" })).status, 403);
  });

  it("PATCH estado: sin estado → 400, estado inválido → 400", async () => {
    assert.equal((await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, {})).status, 400);
    const r = await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "cerrada" });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  it("PATCH estado resuelto fija fechaResolucion; volver a pendiente la limpia", async () => {
    let r = await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "resuelto" });
    assert.equal(r.status, 200);
    assert.ok(r.body.incidencia.fechaResolucion);
    r = await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "pendiente" });
    assert.equal(r.body.incidencia.fechaResolucion, null);
  });

  it("el técnico de otra planta no la toca (403)", async () => {
    assert.equal((await como(tecnicoB).put(`/api/incidencias/${id}`, { titulo: "X" })).status, 403);
  });
});

describe("Materiales, completar y PDF", () => {
  let id;
  before(async () => { id = await crearIncidencia(A, clienteA.id, "Para completar"); });

  it("agregar materiales: sin arreglo → 400; material sin nombre → 400", async () => {
    assert.equal((await como(tecnicoA).post(`/api/incidencias/${id}/materiales`, {})).status, 400);
    const r = await como(tecnicoA).post(`/api/incidencias/${id}/materiales`, { materiales: [{ cantidad: 1 }] });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  it("agrega y borra un material (solo de esa incidencia)", async () => {
    const r = await como(tecnicoA).post(`/api/incidencias/${id}/materiales`, {
      materiales: [{ nombre: "Tubo PVC", cantidad: 2, unidad: "m", costo: 1500 }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const materialId = r.body.materiales[0].id;
    const otra = await crearIncidencia(A, clienteA.id, "Otra");
    assert.equal((await como(tecnicoA).delete(`/api/incidencias/${otra}/materiales/${materialId}`)).status, 404);
    assert.equal((await como(tecnicoA).delete(`/api/incidencias/${id}/materiales/${materialId}`)).status, 200);
  });

  it("completar sin resumen → 400", async () => {
    assert.equal((await como(tecnicoA).put(`/api/incidencias/${id}/completar`, {})).status, 400);
  });

  it("completar: resuelto, resumen, técnico y materiales guardados", async () => {
    const r = await como(tecnicoA).put(`/api/incidencias/${id}/completar`, {
      resumenTrabajo: "Se cambió la válvula",
      materiales: [{ nombre: "Válvula", cantidad: 1, unidad: "u", costo: 20000 }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT * FROM incidencias WHERE id = ?", [id]);
    assert.equal(fila.estado, "resuelto");
    assert.equal(fila.resumenTrabajo, "Se cambió la válvula");
    assert.equal(fila.tecnico_completo_id, tecnicoA.id);
    assert.ok(fila.fechaResolucion);
    const mats = await consultar("SELECT * FROM incidencia_materiales WHERE incidencia_id = ?", [id]);
    assert.equal(mats.length, 1);
  });

  it("GET completa trae materiales y el PDF se genera", async () => {
    const r = await como(tecnicoA).get(`/api/incidencias/${id}/completa`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.incidencia.materiales));
    esPDF(await descargar(tecnicoA, `/api/incidencias/${id}/reporte-pdf`));
  });

  it("PDF de una incidencia inexistente → 404", async () => {
    assert.equal((await descargar(tecnicoA, "/api/incidencias/999999/reporte-pdf")).status, 404);
  });
});

describe("Eliminar", () => {
  it("solo el admin de la planta elimina (técnico 403, admin 200, luego 404)", async () => {
    const id = await crearIncidencia(A, clienteA.id, "Para borrar");
    assert.equal((await como(tecnicoA).delete(`/api/incidencias/${id}`)).status, 403);
    assert.equal((await como(adminA).delete(`/api/incidencias/${id}`)).status, 200);
    assert.equal((await como(adminA).delete(`/api/incidencias/${id}`)).status, 404);
  });
});

describe("Estado inicial del cliente", () => {
  it("el cliente no puede reportar una incidencia ya resuelta: queda pendiente", async () => {
    const r = await como(clienteA).post("/api/incidencias", { plantId: A, titulo: "X", descripcion: "Y", estado: "resuelto" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.incidencia.estado, "pendiente");
  });
});
