// Ciclo de vida de mantenimientos: crear, listar, checklist, estado, materiales, completar, PDF y borrar
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearMantenimiento, consultar
} from "./helpers/bd.js";
import { como, lista, descargar, esPDF } from "./helpers/peticiones.js";

let A, B, adminA, tecnicoA, otroTecnicoA, clienteA, tecnicoB;
const manana = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");
  adminA = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  otroTecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  tecnicoB = await crearUsuario("tecnico");
  for (const u of [adminA, tecnicoA, otroTecnicoA, clienteA]) await asignarPlanta(u.id, A);
  await asignarPlanta(tecnicoB.id, B);
});
after(cerrarBD);

describe("Crear mantenimientos", () => {
  const base = () => ({ plantId: A, tipo: "preventivo", descripcion: "Revisión mensual de bombas", fechaProgramada: manana() });

  it("el técnico programa uno con checklist (201)", async () => {
    const r = await como(tecnicoA).post("/api/mantenimientos", { ...base(), checklistItems: ["Revisar bomba", "  ", "Medir presión"] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.detalles.totalItemsChecklist, 2);
    const items = await consultar("SELECT * FROM mantenimiento_checklist WHERE mantenimientoId = ?", [r.body.mantenimiento.id]);
    assert.equal(items.length, 2);
  });

  it("el cliente no puede crear (403)", async () => {
    assert.equal((await como(clienteA).post("/api/mantenimientos", base())).status, 403);
  });

  it("en una planta ajena → 403", async () => {
    assert.equal((await como(tecnicoA).post("/api/mantenimientos", { ...base(), plantId: B })).status, 403);
  });

  it("validaciones: descripción corta, fecha pasada, tipo y estado inválidos → 400", async () => {
    const casos = [
      { descripcion: "corta" },
      { fechaProgramada: "2020-01-01" },
      { fechaProgramada: "no-es-fecha" },
      { tipo: "urgente" },
      { estado: "cerrado" }
    ];
    for (const c of casos) {
      const r = await como(tecnicoA).post("/api/mantenimientos", { ...base(), ...c });
      assert.equal(r.status, 400, JSON.stringify(c));
    }
  });

  it("checklistItems con elementos que no son texto → 400 (no 500)", async () => {
    const r = await como(tecnicoA).post("/api/mantenimientos", { ...base(), checklistItems: ["Ok", 5] });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
});

describe("Listados", () => {
  before(async () => {
    await crearMantenimiento(A, tecnicoA.id);
    await crearMantenimiento(A, tecnicoA.id);
    await crearMantenimiento(B, tecnicoB.id);
  });

  it("el técnico solo ve los de su planta; paginación con total", async () => {
    const r = await como(tecnicoA).get("/api/mantenimientos?limite=1&pagina=1");
    assert.equal(r.status, 200);
    assert.equal(lista(r.body).length, 1);
    assert.ok(r.body.total >= 2);
    assert.equal(r.body.totalPaginas, r.body.total);
    const todos = lista((await como(tecnicoA).get("/api/mantenimientos?limite=100")).body);
    assert.ok(todos.every((m) => Number(m.plantId) === A));
  });

  it("?plantaId de una planta ajena → 403", async () => {
    assert.equal((await como(tecnicoA).get(`/api/mantenimientos?plantaId=${B}`)).status, 403);
  });

  it("por técnico: no se ven los de otra planta", async () => {
    const r = await como(tecnicoA).get(`/api/mantenimientos/tecnico/${tecnicoB.id}`);
    assert.equal(r.status, 200);
    assert.equal(lista(r.body).length, 0);
  });

  it("resumen del dashboard responde 200", async () => {
    assert.equal((await como(tecnicoA).get("/api/mantenimientos/resumen/dashboard")).status, 200);
  });
});

describe("Actualizar, estado y checklist", () => {
  let id;
  before(async () => { id = await crearMantenimiento(A, tecnicoA.id); });

  it("PUT cambia descripción y reasigna a otro técnico de la planta", async () => {
    const r = await como(adminA).put(`/api/mantenimientos/${id}`, { descripcion: "Nueva descripción larga", userId: otroTecnicoA.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT * FROM mantenimientos WHERE id = ?", [id]);
    assert.equal(fila.userId, otroTecnicoA.id);
  });

  it("PUT no asigna a un técnico de otra planta ni a un cliente (400)", async () => {
    for (const userId of [tecnicoB.id, clienteA.id, 999999]) {
      const r = await como(adminA).put(`/api/mantenimientos/${id}`, { userId });
      assert.equal(r.status, 400, `userId ${userId}: ${JSON.stringify(r.body)}`);
    }
  });

  it("PUT sin campos válidos o con tipo/estado inválido → 400", async () => {
    for (const body of [{ plantId: B }, { tipo: "urgente" }, { estado: "cerrado" }]) {
      assert.equal((await como(adminA).put(`/api/mantenimientos/${id}`, body)).status, 400, JSON.stringify(body));
    }
  });

  it("PATCH estado inválido → 400; iniciar → en_progreso; completado fija fechaRealizada", async () => {
    assert.equal((await como(tecnicoA).patch(`/api/mantenimientos/${id}/estado`, { estado: "cerrado" })).status, 400);
    let r = await como(tecnicoA).post(`/api/mantenimientos/${id}/iniciar`);
    assert.equal(r.body.mantenimiento.estado, "en_progreso");
    r = await como(tecnicoA).patch(`/api/mantenimientos/${id}/estado`, { estado: "completado" });
    assert.equal(r.status, 200);
    assert.ok(r.body.mantenimiento.fechaRealizada);
  });

  it("checklist: agregar, marcar completado; campos inválidos → 400", async () => {
    assert.equal((await como(tecnicoA).post(`/api/mantenimientos/${id}/checklist`, {})).status, 400);
    const r = await como(tecnicoA).post(`/api/mantenimientos/${id}/checklist`, { item: "Limpiar filtro" });
    assert.equal(r.status, 201);
    const itemId = r.body.itemId;
    const ok = await como(tecnicoA).put(`/api/mantenimientos/checklist/${itemId}`, { completado: true, observaciones: "Listo" });
    assert.equal(ok.status, 200);
    const [fila] = await consultar("SELECT * FROM mantenimiento_checklist WHERE id = ?", [itemId]);
    assert.equal(fila.completado, 1);
    assert.equal((await como(tecnicoA).put(`/api/mantenimientos/checklist/${itemId}`, {})).status, 400);
  });

  it("el técnico de otra planta no toca el checklist (403)", async () => {
    const [{ id: itemId }] = await consultar("SELECT id FROM mantenimiento_checklist WHERE mantenimientoId = ? LIMIT 1", [id]);
    assert.equal((await como(tecnicoB).put(`/api/mantenimientos/checklist/${itemId}`, { completado: false })).status, 403);
  });
});

describe("Materiales, completar y PDF", () => {
  let id;
  before(async () => { id = await crearMantenimiento(A, tecnicoA.id); });

  it("material inválido → 400 (no 500)", async () => {
    const r = await como(tecnicoA).post(`/api/mantenimientos/${id}/materiales`, { materiales: [{ material_nombre: "Filtro", cantidad: -1, unidad: "u" }] });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  it("agrega y borra un material", async () => {
    const r = await como(tecnicoA).post(`/api/mantenimientos/${id}/materiales`, { materiales: [{ material_nombre: "Filtro", cantidad: 1, unidad: "u", costo: 5000 }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const materialId = r.body.materiales[0].id;
    assert.equal((await como(tecnicoA).delete(`/api/mantenimientos/${id}/materiales/${materialId}`)).status, 200);
    assert.equal((await como(tecnicoA).delete(`/api/mantenimientos/${id}/materiales/${materialId}`)).status, 404);
  });

  it("completar sin resumen → 400; con resumen → completado, con materiales", async () => {
    assert.equal((await como(tecnicoA).post(`/api/mantenimientos/${id}/completar`, {})).status, 400);
    const r = await como(tecnicoA).post(`/api/mantenimientos/${id}/completar`, {
      resumenTrabajo: "Cambio de filtro",
      materiales: [{ material_nombre: "Filtro", cantidad: 1, unidad: "u", costo: 5000 }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT * FROM mantenimientos WHERE id = ?", [id]);
    assert.equal(fila.estado, "completado");
    assert.ok(fila.fechaRealizada);
    // El resumen va en su propia columna y la descripción queda intacta
    assert.equal(fila.resumenTrabajo, "Cambio de filtro");
    assert.doesNotMatch(fila.descripcion || "", /RESUMEN EJECUCIÓN/);
    assert.equal(r.body.mantenimiento.resumenTrabajo, "Cambio de filtro");
  });

  it("completar con materiales inválidos → 400 y no cambia el estado", async () => {
    const otro = await crearMantenimiento(A, tecnicoA.id);
    const r = await como(tecnicoA).post(`/api/mantenimientos/${otro}/completar`, { resumenTrabajo: "X", materiales: [{ cantidad: 1 }] });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT estado FROM mantenimientos WHERE id = ?", [otro]);
    assert.equal(fila.estado, "pendiente");
  });

  it("el cliente de la planta ve el completo y descarga el PDF", async () => {
    assert.equal((await como(clienteA).get(`/api/mantenimientos/${id}/completo`)).status, 200);
    esPDF(await descargar(clienteA, `/api/mantenimientos/${id}/reporte-pdf`));
  });

  it("PDF ajeno → 403, inexistente → 404", async () => {
    assert.equal((await descargar(tecnicoB, `/api/mantenimientos/${id}/reporte-pdf`)).status, 403);
    assert.equal((await descargar(tecnicoA, "/api/mantenimientos/999999/reporte-pdf")).status, 404);
  });
});

describe("Eliminar", () => {
  it("técnico 403, admin 200 (y borra su checklist en cascada)", async () => {
    const id = await crearMantenimiento(A, tecnicoA.id);
    await consultar("INSERT INTO mantenimiento_checklist (mantenimientoId, item) VALUES (?, 'x')", [id]);
    assert.equal((await como(tecnicoA).delete(`/api/mantenimientos/${id}`)).status, 403);
    assert.equal((await como(adminA).delete(`/api/mantenimientos/${id}`)).status, 200);
    assert.equal((await consultar("SELECT * FROM mantenimiento_checklist WHERE mantenimientoId = ?", [id])).length, 0);
  });
});
