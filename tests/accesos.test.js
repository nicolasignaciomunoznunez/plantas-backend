// Acceso por rol y por planta (regla central de verificarPlantaRol.js)
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import app from "../app.js";
import { como, lista } from "./helpers/peticiones.js";
const plantIdDe = (fila) => Number(fila.plantId ?? fila.plantaId ?? fila.planta_id);

let A, B; // plantas
let superadmin, adminA, tecnicoA, clienteA, clienteSinPlantas, tecnicoSinPlantas, tecnicoB, clienteB;
let incA, incB, mantA, mantB, itemB, reporteA, reporteB;

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");

  superadmin = await crearUsuario("superadmin");
  adminA = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  clienteSinPlantas = await crearUsuario("cliente");
  tecnicoSinPlantas = await crearUsuario("tecnico");
  tecnicoB = await crearUsuario("tecnico");
  clienteB = await crearUsuario("cliente");

  await asignarPlanta(adminA.id, A);
  await asignarPlanta(tecnicoA.id, A);
  await asignarPlanta(clienteA.id, A);
  await asignarPlanta(tecnicoB.id, B);
  await asignarPlanta(clienteB.id, B);

  incA = await crearIncidencia(A, tecnicoA.id, "Fuga en A");
  incB = await crearIncidencia(B, tecnicoB.id, "Fuga en B");
  mantA = await crearMantenimiento(A, tecnicoA.id);
  mantB = await crearMantenimiento(B, tecnicoB.id);
  await consultar("INSERT INTO mantenimiento_checklist (mantenimientoId, item) VALUES (?, 'Revisar bomba')", [mantB]);
  [{ id: itemB }] = await consultar("SELECT id FROM mantenimiento_checklist WHERE mantenimientoId = ?", [mantB]);
  await consultar("INSERT INTO reportes (plantId, generadoPor, titulo) VALUES (?, ?, 'Reporte A')", [A, adminA.id]);
  await consultar("INSERT INTO reportes (plantId, generadoPor, titulo) VALUES (?, ?, 'Reporte B')", [B, tecnicoB.id]);
  [{ id: reporteA }] = await consultar("SELECT id FROM reportes WHERE plantId = ?", [A]);
  [{ id: reporteB }] = await consultar("SELECT id FROM reportes WHERE plantId = ?", [B]);
  await consultar("INSERT INTO plant_data (plantId, nivelLocal) VALUES (?, 1), (?, 2)", [A, B]);
});
after(cerrarBD);

describe("Sin token", () => {
  it("las rutas protegidas responden 401", async () => {
    for (const url of ["/api/plantas", "/api/incidencias", "/api/mantenimientos", "/api/reportes", "/api/dashboard/metricas", "/api/datos-planta/ultimos"]) {
      assert.equal((await request(app).get(url)).status, 401, url);
    }
  });
});

describe("Cliente sin plantas asignadas no ve nada", () => {
  const listados = ["/api/plantas", "/api/incidencias", "/api/mantenimientos", "/api/reportes", "/api/datos-planta/ultimos"];
  for (const url of listados) {
    it(`GET ${url} devuelve lista vacía`, async () => {
      const r = await como(clienteSinPlantas).get(url);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(lista(r.body).length, 0, `${url}: ${JSON.stringify(r.body).slice(0, 300)}`);
    });
  }

  it("no accede a recursos por id ni por planta", async () => {
    const c = como(clienteSinPlantas);
    assert.equal((await c.get(`/api/plantas/${A}`)).status, 403);
    assert.equal((await c.get(`/api/incidencias/${incA}`)).status, 403);
    assert.equal((await c.get(`/api/mantenimientos/${mantA}`)).status, 403);
    assert.equal((await c.get(`/api/reportes/${reporteA}`)).status, 403);
    assert.equal((await c.get(`/api/incidencias/planta/${A}`)).status, 403);
    assert.equal((await c.get(`/api/datos-planta/planta/${A}`)).status, 403);
    assert.equal((await c.post("/api/incidencias", { plantId: A, titulo: "x", descripcion: "x" })).status, 403);
  });

  it("técnico sin plantas tampoco ve incidencias ni crea datos", async () => {
    const t = como(tecnicoSinPlantas);
    assert.equal(lista((await t.get("/api/incidencias")).body).length, 0);
    assert.equal((await t.post("/api/datos-planta", { plantId: A, nivelLocal: 1 })).status, 403);
  });

  it("los resúmenes del dashboard no incluyen datos de otras plantas", async () => {
    const r = await como(clienteSinPlantas).get("/api/incidencias/resumen/dashboard");
    assert.equal(r.status, 200);
    const texto = JSON.stringify(r.body);
    const total = await como(superadmin).get("/api/incidencias/resumen/dashboard");
    assert.notEqual(texto, JSON.stringify(total.body), "el cliente sin plantas ve el mismo resumen que el superadmin");
  });
});

describe("Admin limitado a sus plantas", () => {
  it("lista solo sus plantas e incidencias", async () => {
    const plantas = lista((await como(adminA).get("/api/plantas")).body);
    assert.deepEqual(plantas.map((p) => Number(p.id)), [A]);
    const incidencias = lista((await como(adminA).get("/api/incidencias")).body);
    assert.ok(incidencias.length > 0 && incidencias.every((i) => plantIdDe(i) === A));
    const mantenimientos = lista((await como(adminA).get("/api/mantenimientos")).body);
    assert.ok(mantenimientos.length > 0 && mantenimientos.every((m) => plantIdDe(m) === A));
    const reportes = lista((await como(adminA).get("/api/reportes")).body);
    assert.ok(reportes.length > 0 && reportes.every((r) => plantIdDe(r) === A));
  });

  it("no lee ni modifica plantas ajenas", async () => {
    const a = como(adminA);
    assert.equal((await a.get(`/api/plantas/${B}`)).status, 403);
    assert.equal((await a.get(`/api/plantas/${B}/completa`)).status, 403);
    assert.equal((await a.put(`/api/plantas/${B}`, { nombre: "Hackeada" })).status, 403);
    assert.equal((await a.post(`/api/plantas/${B}/asignar-tecnicos`, { tecnicosIds: [tecnicoA.id] })).status, 403);
    assert.equal((await a.post(`/api/plantas/${B}/asignar-clientes`, { clientesIds: [clienteA.id] })).status, 403);
    assert.equal((await a.post("/api/plantas/asignar", { usuarioId: tecnicoA.id, plantaId: B })).status, 403);
    const [planta] = await consultar("SELECT nombre FROM plants WHERE id = ?", [B]);
    assert.equal(planta.nombre, "Planta B");
  });

  it("no crea ni elimina plantas (solo superadmin)", async () => {
    assert.equal((await como(adminA).post("/api/plantas", { nombre: "Nueva", ubicacion: "X" })).status, 403);
    assert.equal((await como(adminA).delete(`/api/plantas/${A}`)).status, 403);
  });

  it("solo asigna usuarios con el rol correcto en su planta", async () => {
    const a = como(adminA);
    const conCliente = await a.post(`/api/plantas/${A}/asignar-tecnicos`, { tecnicosIds: [clienteA.id] });
    assert.equal(conCliente.status, 400);
    const conAdmin = await a.post(`/api/plantas/${A}/asignar-clientes`, { clientesIds: [superadmin.id] });
    assert.equal(conAdmin.status, 400);
    const ok = await a.post(`/api/plantas/${A}/asignar-tecnicos`, { tecnicosIds: [tecnicoA.id] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  it("no toca incidencias, mantenimientos ni reportes de otra planta", async () => {
    const a = como(adminA);
    assert.equal((await a.get(`/api/incidencias/${incB}`)).status, 403);
    assert.equal((await a.delete(`/api/incidencias/${incB}`)).status, 403);
    assert.equal((await a.get(`/api/mantenimientos/${mantB}/completo`)).status, 403);
    assert.equal((await a.delete(`/api/mantenimientos/${mantB}`)).status, 403);
    assert.equal((await a.get(`/api/reportes/descargar/${reporteB}`)).status, 403);
    assert.equal((await a.delete(`/api/reportes/${reporteB}`)).status, 403);
    assert.equal((await consultar("SELECT id FROM incidencias WHERE id = ?", [incB])).length, 1);
  });
});

describe("Técnico no escribe en plantas ajenas", () => {
  const t = () => como(tecnicoA);

  it("datos de planta: solo en su planta", async () => {
    assert.equal((await t().post("/api/datos-planta", { plantId: B, nivelLocal: 5 })).status, 403);
    assert.equal((await t().post("/api/datos-planta", { plantId: A, nivelLocal: 5 })).status, 201);
  });

  it("incidencias ajenas: no edita, no cambia estado, no completa, no agrega materiales", async () => {
    assert.equal((await t().post("/api/incidencias", { plantId: B, titulo: "x", descripcion: "x" })).status, 403);
    assert.equal((await t().put(`/api/incidencias/${incB}`, { titulo: "Cambiada" })).status, 403);
    assert.equal((await t().patch(`/api/incidencias/${incB}/estado`, { estado: "resuelto" })).status, 403);
    assert.equal((await t().put(`/api/incidencias/${incB}/completar`, { resumenTrabajo: "x" })).status, 403);
    assert.equal((await t().post(`/api/incidencias/${incB}/materiales`, { materiales: [{ nombre: "Tubo", cantidad: 1, unidad: "u" }] })).status, 403);
    const [fila] = await consultar("SELECT titulo, estado FROM incidencias WHERE id = ?", [incB]);
    assert.equal(fila.titulo, "Fuga en B");
    assert.equal(fila.estado, "pendiente");
  });

  it("mantenimientos ajenos: no crea, no inicia, no edita el checklist", async () => {
    assert.equal((await t().post("/api/mantenimientos", { plantId: B, tipo: "preventivo", descripcion: "x", fechaProgramada: "2026-12-31" })).status, 403);
    assert.equal((await t().post(`/api/mantenimientos/${mantB}/iniciar`)).status, 403);
    assert.equal((await t().patch(`/api/mantenimientos/${mantB}/estado`, { estado: "completado" })).status, 403);
    assert.equal((await t().post(`/api/mantenimientos/${mantB}/checklist`, { item: "x" })).status, 403);
    assert.equal((await t().put(`/api/mantenimientos/checklist/${itemB}`, { completado: true })).status, 403);
  });

  it("reportes: no crea en planta ajena", async () => {
    assert.equal((await t().post("/api/reportes", { plantId: B, tipo: "general", titulo: "x" })).status, 403);
  });

  it("no elimina incidencias (solo admin) aunque sean de su planta", async () => {
    assert.equal((await t().delete(`/api/incidencias/${incA}`)).status, 403);
  });

  it("en su planta sí puede trabajar", async () => {
    const r = await t().patch(`/api/incidencias/${incA}/estado`, { estado: "en_progreso" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const m = await t().post("/api/mantenimientos", { plantId: A, tipo: "preventivo", descripcion: "Revisión mensual de bombas", fechaProgramada: "2026-12-31" });
    assert.equal(m.status, 201, JSON.stringify(m.body));
  });

  it("recurso inexistente: 404", async () => {
    assert.equal((await t().get("/api/incidencias/999999")).status, 404);
    assert.equal((await t().get("/api/mantenimientos/999999")).status, 404);
  });
});

describe("Cliente con planta", () => {
  it("crea incidencias en su planta y solo ve las suyas", async () => {
    const c = como(clienteA);
    const creada = await c.post("/api/incidencias", { plantId: A, titulo: "Sin agua", descripcion: "No llega agua" });
    assert.equal(creada.status, 201, JSON.stringify(creada.body));
    const [{ id: propia }] = await consultar("SELECT id FROM incidencias WHERE userId = ?", [clienteA.id]);

    assert.equal((await c.get(`/api/incidencias/${propia}`)).status, 200);
    // Regla del controlador: el cliente solo ve las incidencias que él reportó
    assert.equal((await c.get(`/api/incidencias/${incA}`)).status, 403);
    assert.equal((await c.get(`/api/incidencias/${incB}`)).status, 403);
    const suyas = lista((await c.get("/api/incidencias")).body);
    assert.deepEqual(suyas.map((i) => Number(i.id)), [propia]);
  });

  // Regresión: el formulario de incidencias del cliente carga sus plantas con
  // GET /plantas/cliente/:id; si responde 403 el selector queda vacío y no puede reportar.
  it("tras asignarle una planta, la ve en su lista y puede reportar en ella", async () => {
    const nuevo = await crearUsuario("cliente");
    const asignar = await como(adminA).post(`/api/plantas/${A}/asignar-clientes`, { clientesIds: [clienteA.id, nuevo.id] });
    assert.equal(asignar.status, 200, JSON.stringify(asignar.body));

    const c = como(nuevo);
    for (const url of [`/api/plantas/cliente/${nuevo.id}`, "/api/plantas"]) {
      const r = await c.get(url);
      assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body)}`);
      assert.deepEqual(lista(r.body).map((p) => Number(p.id)), [A], url);
    }
    const creada = await c.post("/api/incidencias", { plantId: A, titulo: "Baja presión", descripcion: "Presión baja en la red" });
    assert.equal(creada.status, 201, JSON.stringify(creada.body));

    // Pero no puede listar las plantas de otro cliente
    assert.equal((await c.get(`/api/plantas/cliente/${clienteB.id}`)).status, 403);
  });

  it("no edita incidencias ni registra datos, y solo ve datos de su planta", async () => {
    const c = como(clienteA);
    assert.equal((await c.put(`/api/incidencias/${incA}`, { titulo: "x" })).status, 403);
    assert.equal((await c.post("/api/datos-planta", { plantId: A, nivelLocal: 1 })).status, 403);
    const datos = lista((await c.get("/api/datos-planta/ultimos")).body);
    assert.ok(datos.length > 0 && datos.every((d) => plantIdDe(d) === A));
  });
});

describe("Superadmin", () => {
  it("ve todas las plantas e incidencias", async () => {
    const plantas = lista((await como(superadmin).get("/api/plantas")).body);
    assert.ok([A, B].every((id) => plantas.some((p) => Number(p.id) === id)));
    assert.equal((await como(superadmin).get(`/api/incidencias/${incB}`)).status, 200);
  });

  it("crea plantas", async () => {
    const r = await como(superadmin).post("/api/plantas", { nombre: "Planta C", ubicacion: "Sur" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });
});
