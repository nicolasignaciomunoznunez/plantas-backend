// Técnico asignado a incidencias y mantenimientos: quién puede asignar, a quién,
// filtro "asignadas a mí", lista de técnicos de la planta y push al técnico.
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import "./helpers/correo.js";
import { pushEnviados } from "./helpers/push.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import { como, lista } from "./helpers/peticiones.js";
import { esperarNotificaciones } from "../services/notificaciones.js";

const token = (n) => `ExponentPushToken[asignacion-${n}]`;
const manana = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);

let A, B, adminA, adminB, tecnicoA, otroTecnicoA, tecnicoSinVerificar, clienteA, tecnicoB, superadmin;

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");
  adminA = await crearUsuario("admin");
  adminB = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  otroTecnicoA = await crearUsuario("tecnico");
  tecnicoSinVerificar = await crearUsuario("tecnico", { verificado: false });
  clienteA = await crearUsuario("cliente");
  tecnicoB = await crearUsuario("tecnico");
  superadmin = await crearUsuario("superadmin");
  for (const u of [adminA, tecnicoA, otroTecnicoA, tecnicoSinVerificar, clienteA]) await asignarPlanta(u.id, A);
  for (const u of [adminB, tecnicoB]) await asignarPlanta(u.id, B);
  await como(tecnicoA).post("/api/notificaciones/dispositivos", { token: token(1), plataforma: "android" });
  await como(adminA).post("/api/notificaciones/dispositivos", { token: token(2), plataforma: "ios" });
});
after(cerrarBD);
beforeEach(async () => {
  await esperarNotificaciones();
  pushEnviados.length = 0;
});

describe("Asignar técnico a una incidencia", () => {
  let id;
  before(async () => { id = await crearIncidencia(A, clienteA.id, "Fuga en filtro"); });
  const ruta = () => `/api/incidencias/${id}/tecnico`;

  it("el admin asigna un técnico de la planta: queda en el detalle y en la lista", async () => {
    const r = await como(adminA).patch(ruta(), { tecnicoId: tecnicoA.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.incidencia.tecnicoAsignadoId, tecnicoA.id);
    assert.match(r.body.incidencia.tecnicoAsignadoNombre, /Usuario tecnico/);

    const detalle = await como(clienteA).get(`/api/incidencias/${id}`);
    assert.equal(detalle.body.incidencia.tecnicoAsignadoId, tecnicoA.id);
    const enLista = lista((await como(adminA).get("/api/incidencias?limite=50")).body).find((i) => i.id === id);
    assert.equal(enLista.tecnicoAsignadoNombre, r.body.incidencia.tecnicoAsignadoNombre);
  });

  it("el técnico recibe un push que abre la incidencia; nadie más", async () => {
    await como(adminA).patch(ruta(), { tecnicoId: null });
    await esperarNotificaciones();
    pushEnviados.length = 0;
    await como(adminA).patch(ruta(), { tecnicoId: tecnicoA.id });
    await esperarNotificaciones();
    assert.deepEqual(pushEnviados.map((m) => m.to), [token(1)]);
    assert.equal(pushEnviados[0].title, "Te asignaron una incidencia");
    assert.match(pushEnviados[0].body, /Fuga en filtro \(Planta A\)/);
    assert.deepEqual(pushEnviados[0].data, { tipo: "incidencia", id });
  });

  it("repetir la misma asignación no vuelve a avisar", async () => {
    const r = await como(adminA).patch(ruta(), { tecnicoId: tecnicoA.id });
    assert.equal(r.status, 200);
    await esperarNotificaciones();
    assert.equal(pushEnviados.length, 0);
  });

  it("?asignadas=mias: el técnico ve solo las suyas", async () => {
    const otra = await crearIncidencia(A, clienteA.id, "Sin asignar");
    const mias = lista((await como(tecnicoA).get("/api/incidencias?asignadas=mias&limite=50")).body).map((i) => i.id);
    assert.deepEqual(mias, [id]);
    const todas = lista((await como(tecnicoA).get("/api/incidencias?limite=50")).body).map((i) => i.id);
    assert.ok(todas.includes(otra));
    assert.deepEqual(lista((await como(otroTecnicoA).get("/api/incidencias?asignadas=mias")).body), []);
  });

  it("solo admin (o superadmin): técnico y cliente → 403", async () => {
    assert.equal((await como(tecnicoA).patch(ruta(), { tecnicoId: otroTecnicoA.id })).status, 403);
    assert.equal((await como(clienteA).patch(ruta(), { tecnicoId: tecnicoA.id })).status, 403);
    assert.equal((await como(superadmin).patch(ruta(), { tecnicoId: otroTecnicoA.id })).status, 200);
  });

  it("un admin de otra planta → 403; incidencia inexistente → 404", async () => {
    assert.equal((await como(adminB).patch(ruta(), { tecnicoId: tecnicoB.id })).status, 403);
    assert.equal((await como(adminA).patch("/api/incidencias/999999/tecnico", { tecnicoId: tecnicoA.id })).status, 404);
  });

  it("solo técnicos verificados de la planta; datos inválidos → 400", async () => {
    const casos = [
      {},
      { tecnicoId: "abc" },
      { tecnicoId: true },
      { tecnicoId: 0 },
      { tecnicoId: tecnicoB.id },          // técnico de otra planta
      { tecnicoId: tecnicoSinVerificar.id },
      { tecnicoId: clienteA.id },          // no es técnico
      { tecnicoId: adminA.id }
    ];
    for (const c of casos) {
      const r = await como(adminA).patch(ruta(), c);
      assert.equal(r.status, 400, JSON.stringify(c));
    }
  });

  it("null quita la asignación", async () => {
    const r = await como(adminA).patch(ruta(), { tecnicoId: null });
    assert.equal(r.status, 200);
    assert.equal(r.body.incidencia.tecnicoAsignadoId, null);
    assert.equal(r.body.incidencia.tecnicoAsignadoNombre, null);
  });

  it("una incidencia resuelta no se puede asignar (409), pero sí quitar", async () => {
    const cerrada = await crearIncidencia(A, clienteA.id, "Cerrada");
    await consultar("UPDATE incidencias SET estado = 'resuelto' WHERE id = ?", [cerrada]);
    assert.equal((await como(adminA).patch(`/api/incidencias/${cerrada}/tecnico`, { tecnicoId: tecnicoA.id })).status, 409);
    assert.equal((await como(adminA).patch(`/api/incidencias/${cerrada}/tecnico`, { tecnicoId: null })).status, 200);
  });

  it("si se borra el técnico, la asignación queda vacía", async () => {
    const temporal = await crearUsuario("tecnico");
    await asignarPlanta(temporal.id, A);
    await como(adminA).patch(ruta(), { tecnicoId: temporal.id });
    await consultar("DELETE FROM usuario_plantas WHERE usuario_id = ?", [temporal.id]);
    await consultar("DELETE FROM users WHERE id = ?", [temporal.id]);
    const [fila] = await consultar("SELECT tecnicoAsignadoId FROM incidencias WHERE id = ?", [id]);
    assert.equal(fila.tecnicoAsignadoId, null);
  });
});

describe("Asignar técnico a un mantenimiento", () => {
  let id;
  before(async () => { id = await crearMantenimiento(A, adminA.id); });

  it("el admin asigna; el técnico recibe el push y lo ve en ?asignadas=mias", async () => {
    const r = await como(adminA).patch(`/api/mantenimientos/${id}/tecnico`, { tecnicoId: tecnicoA.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mantenimiento.tecnicoAsignadoId, tecnicoA.id);
    await esperarNotificaciones();
    assert.deepEqual(pushEnviados.map((m) => m.to), [token(1)]);
    assert.equal(pushEnviados[0].title, "Te asignaron un mantenimiento");
    assert.deepEqual(pushEnviados[0].data, { tipo: "mantenimiento", id });

    const mios = lista((await como(tecnicoA).get("/api/mantenimientos?asignadas=mias")).body).map((m) => m.id);
    assert.deepEqual(mios, [id]);
    const r2 = await como(tecnicoA).get("/api/mantenimientos?asignadas=mias");
    assert.equal(r2.body.total, 1);
  });

  it("?estado filtra la lista de mantenimientos (y se combina con ?asignadas)", async () => {
    const enCurso = await crearMantenimiento(A, adminA.id);
    await consultar("UPDATE mantenimientos SET estado = 'en_progreso', tecnicoAsignadoId = ? WHERE id = ?", [tecnicoA.id, enCurso]);
    const r = await como(adminA).get("/api/mantenimientos?estado=en_progreso&limite=50");
    assert.deepEqual(lista(r.body).map((m) => m.id), [enCurso]);
    assert.equal(r.body.total, 1);
    const mios = lista((await como(tecnicoA).get("/api/mantenimientos?asignadas=mias&estado=pendiente")).body).map((m) => m.id);
    assert.deepEqual(mios, [id]);
    await consultar("UPDATE mantenimientos SET tecnicoAsignadoId = NULL WHERE id = ?", [enCurso]);
  });

  it("el detalle trae el nombre del técnico asignado", async () => {
    const r = await como(clienteA).get(`/api/mantenimientos/${id}`);
    assert.equal(r.status, 200);
    const m = r.body.mantenimiento;
    assert.equal(m.tecnicoAsignadoId, tecnicoA.id);
    assert.match(m.tecnicoAsignadoNombre, /Usuario tecnico/);
  });

  it("el técnico no puede asignar (403); un mantenimiento completado no se asigna (409)", async () => {
    assert.equal((await como(tecnicoA).patch(`/api/mantenimientos/${id}/tecnico`, { tecnicoId: otroTecnicoA.id })).status, 403);
    const cerrado = await crearMantenimiento(A, adminA.id);
    await consultar("UPDATE mantenimientos SET estado = 'completado' WHERE id = ?", [cerrado]);
    assert.equal((await como(adminA).patch(`/api/mantenimientos/${cerrado}/tecnico`, { tecnicoId: tecnicoA.id })).status, 409);
  });

  it("al programar, el admin puede elegir el técnico (y se le avisa)", async () => {
    const r = await como(adminA).post("/api/mantenimientos", {
      plantId: A, tipo: "preventivo", descripcion: "Cambio de membranas", fechaProgramada: manana(),
      tecnicoAsignadoId: otroTecnicoA.id
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.mantenimiento.tecnicoAsignadoId, otroTecnicoA.id);
    await esperarNotificaciones();
    // otroTecnicoA no tiene teléfono registrado: no sale ningún push
    assert.equal(pushEnviados.length, 0);
  });

  it("al programar: técnico de otra planta → 400; un técnico no puede elegirlo → 403", async () => {
    const base = { plantId: A, tipo: "preventivo", descripcion: "Revisión de bombas", fechaProgramada: manana() };
    assert.equal((await como(adminA).post("/api/mantenimientos", { ...base, tecnicoAsignadoId: tecnicoB.id })).status, 400);
    assert.equal((await como(tecnicoA).post("/api/mantenimientos", { ...base, tecnicoAsignadoId: tecnicoA.id })).status, 403);
    // Sin técnico sigue funcionando como antes
    assert.equal((await como(tecnicoA).post("/api/mantenimientos", base)).status, 201);
  });
});

describe("Técnicos de la planta", () => {
  it("el admin ve los técnicos verificados de su planta (solo id y nombre)", async () => {
    const r = await como(adminA).get(`/api/plantas/${A}/tecnicos`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ids = r.body.tecnicos.map((t) => t.id).sort();
    assert.deepEqual(ids, [tecnicoA.id, otroTecnicoA.id].sort());
    assert.deepEqual(Object.keys(r.body.tecnicos[0]).sort(), ["id", "nombre"]);
  });

  it("de otra planta → 403; técnico y cliente → 403", async () => {
    assert.equal((await como(adminA).get(`/api/plantas/${B}/tecnicos`)).status, 403);
    assert.equal((await como(tecnicoA).get(`/api/plantas/${A}/tecnicos`)).status, 403);
    assert.equal((await como(clienteA).get(`/api/plantas/${A}/tecnicos`)).status, 403);
  });
});
