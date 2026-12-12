// Reportes (PDF al vuelo), datos de sensores y dashboard
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import { como, lista, descargar, esPDF } from "./helpers/peticiones.js";

let A, B, superadmin, adminA, tecnicoA, clienteA, tecnicoB;

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");
  superadmin = await crearUsuario("superadmin");
  adminA = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  tecnicoB = await crearUsuario("tecnico");
  for (const u of [adminA, tecnicoA, clienteA]) await asignarPlanta(u.id, A);
  await asignarPlanta(tecnicoB.id, B);
  await crearIncidencia(A, clienteA.id, "Fuga reciente");
  await crearMantenimiento(A, tecnicoA.id);
});
after(cerrarBD);

describe("Reportes", () => {
  let reporteId;

  it("el técnico crea un reporte con valores por defecto (201)", async () => {
    const r = await como(tecnicoA).post("/api/reportes", { plantId: A });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.reporte.tipo, "general");
    assert.equal(r.body.reporte.periodo, "mensual");
    reporteId = r.body.reporte.id;
  });

  it("sin plantId → 400; planta ajena → 403; cliente → 403", async () => {
    assert.equal((await como(tecnicoA).post("/api/reportes", {})).status, 400);
    assert.equal((await como(tecnicoA).post("/api/reportes", { plantId: B })).status, 403);
    assert.equal((await como(clienteA).post("/api/reportes", { plantId: A })).status, 403);
  });

  it("tipo o periodo inválidos → 400 (no 500)", async () => {
    for (const body of [{ tipo: "secreto" }, { periodo: "quincenal" }]) {
      const r = await como(tecnicoA).post("/api/reportes", { plantId: A, ...body });
      assert.equal(r.status, 400, JSON.stringify(r.body));
    }
  });

  it("cada período genera un PDF válido", async () => {
    for (const periodo of ["diario", "semanal", "mensual", "trimestral", "anual"]) {
      for (const tipo of ["general", "incidencias", "mantenimiento", "rendimiento", "calidad"]) {
        const r = await como(tecnicoA).post("/api/reportes", { plantId: A, periodo, tipo, titulo: `R ${periodo} ${tipo}` });
        assert.equal(r.status, 201);
        esPDF(await descargar(tecnicoA, `/api/reportes/descargar/${r.body.reporte.id}`));
      }
    }
  });

  it("el cliente de la planta lista y descarga; el técnico de otra planta no", async () => {
    const r = await como(clienteA).get("/api/reportes");
    assert.equal(r.status, 200);
    assert.ok(lista(r.body).length >= 1);
    esPDF(await descargar(clienteA, `/api/reportes/descargar/${reporteId}`));
    assert.equal((await descargar(tecnicoB, `/api/reportes/descargar/${reporteId}`)).status, 403);
    assert.equal((await como(tecnicoB).get(`/api/reportes/${reporteId}`)).status, 403);
  });

  it("descargar inexistente → 404", async () => {
    assert.equal((await descargar(tecnicoA, "/api/reportes/descargar/999999")).status, 404);
  });

  it("paginación de reportes", async () => {
    const r = await como(tecnicoA).get("/api/reportes?limite=2&pagina=1");
    assert.equal(r.status, 200);
    assert.equal(lista(r.body).length, 2);
  });

  it("solo el admin borra (técnico 403, admin 200)", async () => {
    assert.equal((await como(tecnicoA).delete(`/api/reportes/${reporteId}`)).status, 403);
    assert.equal((await como(adminA).delete(`/api/reportes/${reporteId}`)).status, 200);
    assert.equal((await como(adminA).get(`/api/reportes/${reporteId}`)).status, 404);
  });
});

describe("Datos de sensores", () => {
  it("el técnico registra una lectura parcial (201, faltantes en NULL)", async () => {
    const r = await como(tecnicoA).post("/api/datos-planta", { plantId: A, nivelLocal: 3.5, cloro: 0.8 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT * FROM plant_data WHERE id = ?", [r.body.dato.id]);
    assert.equal(Number(fila.nivelLocal), 3.5);
    assert.equal(fila.presion, null);
  });

  it("el cliente no registra (403) y nadie registra en planta ajena (403)", async () => {
    assert.equal((await como(clienteA).post("/api/datos-planta", { plantId: A, nivelLocal: 1 })).status, 403);
    assert.equal((await como(tecnicoA).post("/api/datos-planta", { plantId: B, nivelLocal: 1 })).status, 403);
  });

  it("valores no numéricos o fecha inválida → 400 (no 500)", async () => {
    for (const body of [{ presion: "alta" }, { nivelLocal: 1, timestamp: "ayer" }]) {
      const r = await como(tecnicoA).post("/api/datos-planta", { plantId: A, ...body });
      assert.equal(r.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    }
  });

  it("lectura sin ningún sensor → 400", async () => {
    const r = await como(tecnicoA).post("/api/datos-planta", { plantId: A });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  it("listado por planta con paginación", async () => {
    await como(tecnicoA).post("/api/datos-planta", { plantId: A, nivelLocal: 4 });
    const r = await como(clienteA).get(`/api/datos-planta/planta/${A}?limite=1&pagina=1`);
    assert.equal(r.status, 200);
    assert.equal(lista(r.body).length, 1);
    assert.equal((await como(clienteA).get(`/api/datos-planta/planta/${B}`)).status, 403);
  });

  it("rango de fechas: faltan fechas → 400; rango válido devuelve datos", async () => {
    assert.equal((await como(tecnicoA).get(`/api/datos-planta/planta/${A}/rango`)).status, 400);
    const r = await como(tecnicoA).get(`/api/datos-planta/planta/${A}/rango?fechaInicio=2000-01-01&fechaFin=2100-01-01`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(lista(r.body).length >= 2);
  });

  it("rango con fecha inválida → 400 (no 500)", async () => {
    const r = await como(tecnicoA).get(`/api/datos-planta/planta/${A}/rango?fechaInicio=hoy&fechaFin=mañana`);
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  it("últimos datos: solo de las plantas del usuario", async () => {
    await consultar("INSERT INTO plant_data (plantId, nivelLocal) VALUES (?, 9)", [B]);
    const filas = lista((await como(tecnicoA).get("/api/datos-planta/ultimos")).body);
    assert.ok(filas.length >= 1);
    assert.ok(filas.every((d) => Number(d.plantId) === A));
  });
});

describe("Dashboard", () => {
  for (const ruta of ["metricas", "plantas", "completo"]) {
    it(`GET /dashboard/${ruta} responde 200 y la segunda vez sale de la caché`, async () => {
      const r1 = await como(tecnicoA).get(`/api/dashboard/${ruta}`);
      assert.equal(r1.status, 200, JSON.stringify(r1.body));
      const r2 = await como(tecnicoA).get(`/api/dashboard/${ruta}`);
      assert.equal(r2.status, 200);
      assert.equal(r2.body.fromCache, true);
    });
  }

  it("una incidencia nueva se ve al tiro en las métricas (la escritura vacía la caché)", async () => {
    const antes = await como(tecnicoA).get("/api/dashboard/metricas");
    assert.equal(antes.status, 200);
    const pendientes = antes.body.metricas.incidencias.pendientes;
    assert.equal((await como(tecnicoA).get("/api/dashboard/metricas")).body.fromCache, true);

    const creada = await como(tecnicoA).post("/api/incidencias", { plantId: A, titulo: "Fuga", descripcion: "Pierde agua" });
    assert.equal(creada.status, 201, JSON.stringify(creada.body));

    const despues = await como(tecnicoA).get("/api/dashboard/metricas");
    assert.equal(despues.body.fromCache, false);
    assert.equal(despues.body.metricas.incidencias.pendientes, pendientes + 1);
  });

  it("una escritura rechazada no vacía la caché", async () => {
    await como(tecnicoA).get("/api/dashboard/metricas");
    const r = await como(tecnicoA).post("/api/incidencias", { plantId: B, titulo: "X", descripcion: "Y" });
    assert.ok(r.status >= 400);
    assert.equal((await como(tecnicoA).get("/api/dashboard/metricas")).body.fromCache, true);
  });

  it("las plantas del dashboard son solo las del usuario", async () => {
    const r = await como(tecnicoB).get("/api/dashboard/plantas");
    const filas = lista(r.body);
    assert.ok(filas.every((p) => Number(p.id) === B), JSON.stringify(filas).slice(0, 300));
  });

  it("caché: cada usuario vacía la suya; solo el superadmin vacía la de otro", async () => {
    await como(tecnicoA).delete(`/api/dashboard/cache?usuarioId=${tecnicoB.id}`);
    let estado = (await como(tecnicoB).get("/api/dashboard/cache/estado")).body.estado;
    assert.ok(estado.cachesUsuario.length >= 1, "el técnico A no debe vaciar la caché del técnico B");

    await como(superadmin).delete(`/api/dashboard/cache?usuarioId=${tecnicoB.id}`);
    estado = (await como(tecnicoB).get("/api/dashboard/cache/estado")).body.estado;
    assert.equal(estado.cachesUsuario.length, 0);
  });
});

describe("PDF de reportes y la regla del cliente", () => {
  it("al cliente solo se le muestran sus incidencias; técnico y admin ven todas", async () => {
    const { incidenciasVisiblesPara } = await import("../controllers/reporteController.js");
    const incidencias = [{ id: 1, userId: clienteA.id }, { id: 2, userId: tecnicoA.id }, { id: 3, userId: 999 }];
    assert.deepEqual(incidenciasVisiblesPara({ id: clienteA.id, rol: "cliente" }, incidencias).map((i) => i.id), [1]);
    assert.equal(incidenciasVisiblesPara({ id: tecnicoA.id, rol: "tecnico" }, incidencias).length, 3);
    assert.equal(incidenciasVisiblesPara({ id: adminA.id, rol: "admin" }, incidencias).length, 3);
  });

  it("el cliente descarga el reporte de incidencias de su planta (PDF válido)", async () => {
    await crearIncidencia(A, tecnicoA.id, "Incidencia de otro usuario");
    const r = await como(tecnicoA).post("/api/reportes", { plantId: A, tipo: "incidencias" });
    esPDF(await descargar(clienteA, `/api/reportes/descargar/${r.body.reporte.id}`));
  });
});
