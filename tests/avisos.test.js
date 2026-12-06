// Avisos por correo: incidencia resuelta y mantenimiento completado
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { bandeja } from "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import { como } from "./helpers/peticiones.js";
import { esperarNotificaciones } from "../services/notificaciones.js";

let A, B, adminA, adminB, tecnicoA, clienteA, otroClienteA, clienteSinVerificar, clienteB;

// Correos enviados (EmailService.sendEmail interceptado): [{ para, asunto, html }]
const enviados = async () => {
  await esperarNotificaciones();
  return bandeja
    .filter((c) => c.metodo === "sendEmail")
    .map(({ args: [para, asunto, html] }) => ({ para, asunto, html }));
};
const destinatarios = async () => (await enviados()).map((c) => c.para).sort();
const correos = (...usuarios) => usuarios.map((u) => u.email).sort();

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  B = await crearPlanta("Planta B");
  adminA = await crearUsuario("admin");
  adminB = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  otroClienteA = await crearUsuario("cliente");
  clienteSinVerificar = await crearUsuario("cliente", { verificado: false });
  clienteB = await crearUsuario("cliente");
  for (const u of [adminA, tecnicoA, clienteA, otroClienteA, clienteSinVerificar]) await asignarPlanta(u.id, A);
  for (const u of [adminB, clienteB]) await asignarPlanta(u.id, B);
});
after(cerrarBD);
beforeEach(async () => {
  await esperarNotificaciones();
  bandeja.length = 0;
});

describe("Aviso de incidencia resuelta", () => {
  it("al completarla avisa a quien la reportó y a los admin de la planta, no al técnico", async () => {
    const id = await crearIncidencia(A, clienteA.id, "Bomba sin presión");
    const r = await como(tecnicoA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "Se cambió el sello" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await destinatarios(), correos(clienteA, adminA));
    const [correo] = await enviados();
    assert.match(correo.asunto, /Incidencia resuelta: Bomba sin presión/);
    assert.match(correo.html, /Se cambió el sello/);
    assert.match(correo.html, /Planta A/);
  });

  it("no avisa a otros clientes de la planta ni a otras plantas", async () => {
    const id = await crearIncidencia(A, clienteA.id);
    await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "resuelto" });
    const lista = await destinatarios();
    assert.ok(lista.length > 0);
    for (const u of [otroClienteA, clienteSinVerificar, adminB, clienteB, tecnicoA]) {
      assert.ok(!lista.includes(u.email), `no debía avisar a ${u.rol} ${u.email}`);
    }
  });

  it("cambiar el estado a resuelto también avisa; a en_progreso no", async () => {
    const id = await crearIncidencia(A, clienteA.id);
    await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "en_progreso" });
    assert.deepEqual(await destinatarios(), []);
    await como(tecnicoA).put(`/api/incidencias/${id}`, { estado: "resuelto" });
    assert.deepEqual(await destinatarios(), correos(clienteA, adminA));
  });

  it("si ya estaba resuelta no vuelve a avisar", async () => {
    const id = await crearIncidencia(A, clienteA.id);
    await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "resuelto" });
    await esperarNotificaciones();
    bandeja.length = 0;
    await como(tecnicoA).patch(`/api/incidencias/${id}/estado`, { estado: "resuelto" });
    assert.deepEqual(await destinatarios(), []);
  });

  it("no avisa al admin que la resuelve, ni dos veces al reportante admin", async () => {
    const id = await crearIncidencia(A, tecnicoA.id);
    await como(adminA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "Listo" });
    assert.deepEqual(await destinatarios(), correos(tecnicoA));
  });

  it("el reportante que ya no tiene la planta asignada no recibe el aviso", async () => {
    const exCliente = await crearUsuario("cliente");
    const id = await crearIncidencia(A, exCliente.id);
    await como(tecnicoA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "Listo" });
    assert.deepEqual(await destinatarios(), correos(adminA));
  });

  it("escapa el HTML del título y del resumen", async () => {
    const id = await crearIncidencia(A, clienteA.id, '<a href="https://malo.test">clic</a>');
    await como(tecnicoA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "<script>x</script>" });
    const lista = await enviados();
    assert.ok(lista.length > 0);
    for (const { html } of lista) {
      assert.ok(!html.includes("<script>x"), "resumen sin escapar");
      assert.ok(!html.includes('<a href="https://malo.test">'), "título sin escapar");
      assert.match(html, /&lt;script&gt;/);
    }
  });

  it("si falla el correo la incidencia se resuelve igual", async () => {
    const { default: EmailService } = await import("../services/BrevoService.js");
    const original = EmailService.sendEmail;
    EmailService.sendEmail = async () => { throw new Error("SMTP caído"); };
    try {
      const id = await crearIncidencia(A, clienteA.id);
      const r = await como(tecnicoA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "Listo" });
      assert.equal(r.status, 200);
      await esperarNotificaciones();
      const [fila] = await consultar("SELECT estado FROM incidencias WHERE id = ?", [id]);
      assert.equal(fila.estado, "resuelto");
    } finally {
      EmailService.sendEmail = original;
    }
  });
});

describe("Aviso de mantenimiento completado", () => {
  it("al completarlo avisa a los clientes verificados y admin de la planta", async () => {
    const id = await crearMantenimiento(A, tecnicoA.id);
    const r = await como(tecnicoA).post(`/api/mantenimientos/${id}/completar`, { resumenTrabajo: "Bombas revisadas" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await destinatarios(), correos(clienteA, otroClienteA, adminA));
    const [correo] = await enviados();
    assert.match(correo.asunto, /Mantenimiento preventivo completado - Planta A/);
    assert.match(correo.html, /Bombas revisadas/);
  });

  it("cambiar el estado a completado avisa una sola vez y nunca a quien lo cambia", async () => {
    const id = await crearMantenimiento(A, tecnicoA.id);
    await como(adminA).patch(`/api/mantenimientos/${id}/estado`, { estado: "completado" });
    assert.deepEqual(await destinatarios(), correos(clienteA, otroClienteA));
    bandeja.length = 0;
    await como(adminA).put(`/api/mantenimientos/${id}`, { estado: "completado" });
    await como(tecnicoA).post(`/api/mantenimientos/${id}/completar`, { resumenTrabajo: "Otra vez" });
    assert.deepEqual(await destinatarios(), []);
  });

  it("iniciar un mantenimiento no avisa", async () => {
    const id = await crearMantenimiento(A, tecnicoA.id);
    await como(tecnicoA).post(`/api/mantenimientos/${id}/iniciar`);
    assert.deepEqual(await destinatarios(), []);
  });
});
