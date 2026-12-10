// Notificaciones push: registro de dispositivos, envío junto a los correos
// y limpieza de tokens que Expo da por no registrados.
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import { pushEnviados, enviarOriginal } from "./helpers/push.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta, crearIncidencia, consultar
} from "./helpers/bd.js";
import { como } from "./helpers/peticiones.js";
import { esperarNotificaciones } from "../services/notificaciones.js";
import app from "../app.js";

const token = (n) => `ExponentPushToken[prueba-${n}]`;
const dispositivosDe = (u) =>
  consultar(`SELECT token, plataforma FROM dispositivos_push WHERE usuario_id = ? ORDER BY token`, [u.id]);

let A, adminA, tecnicoA, clienteA, otroCliente;

before(async () => {
  await prepararBD();
  A = await crearPlanta("Planta A");
  adminA = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  otroCliente = await crearUsuario("cliente");
  for (const u of [adminA, tecnicoA, clienteA]) await asignarPlanta(u.id, A);
});
after(cerrarBD);
beforeEach(async () => {
  await esperarNotificaciones();
  pushEnviados.length = 0;
});

describe("Registro de dispositivos", () => {
  it("registra el token del teléfono; repetirlo no duplica", async () => {
    const r = await como(clienteA).post("/api/notificaciones/dispositivos", { token: token(1), plataforma: "android" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await como(clienteA).post("/api/notificaciones/dispositivos", { token: token(1), plataforma: "android" });
    assert.deepEqual(await dispositivosDe(clienteA), [{ token: token(1), plataforma: "android" }]);
  });

  it("si otra cuenta inicia sesión en el mismo teléfono, el token pasa a ella", async () => {
    await como(otroCliente).post("/api/notificaciones/dispositivos", { token: token(1), plataforma: "ios" });
    assert.deepEqual(await dispositivosDe(clienteA), []);
    assert.deepEqual(await dispositivosDe(otroCliente), [{ token: token(1), plataforma: "ios" }]);
    // Vuelve a la cuenta original para el resto de las pruebas
    await como(clienteA).post("/api/notificaciones/dispositivos", { token: token(1), plataforma: "android" });
  });

  it("valida token y plataforma; exige sesión", async () => {
    assert.equal((await como(clienteA).post("/api/notificaciones/dispositivos", { token: "abc" })).status, 400);
    assert.equal((await como(clienteA).post("/api/notificaciones/dispositivos", { token: token(2), plataforma: "windows" })).status, 400);
    assert.equal((await request(app).post("/api/notificaciones/dispositivos").send({ token: token(2) })).status, 401);
  });

  it("solo se borra un token propio", async () => {
    await como(tecnicoA).post("/api/notificaciones/dispositivos", { token: token(3) });
    const ruta = `/api/notificaciones/dispositivos/${encodeURIComponent(token(3))}`;
    assert.equal((await como(clienteA).delete(ruta)).status, 404);
    assert.equal((await como(tecnicoA).delete(ruta)).status, 200);
    assert.deepEqual(await dispositivosDe(tecnicoA), []);
  });
});

describe("Push junto a los correos", () => {
  it("incidencia resuelta: push a quien la reportó, no a quien la resolvió", async () => {
    await como(tecnicoA).post("/api/notificaciones/dispositivos", { token: token(4) });
    const id = await crearIncidencia(A, clienteA.id, "Bomba sin presión");
    const r = await como(tecnicoA).put(`/api/incidencias/${id}/completar`, { resumenTrabajo: "Listo" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await esperarNotificaciones();
    assert.deepEqual(pushEnviados.map((m) => m.to), [token(1)]);
    assert.equal(pushEnviados[0].title, "Incidencia resuelta");
    assert.match(pushEnviados[0].body, /Bomba sin presión/);
    assert.deepEqual(pushEnviados[0].data, { tipo: "incidencia", id });
  });

  it("solicitud de cotización: push a los admin de la planta", async () => {
    await como(adminA).post("/api/notificaciones/dispositivos", { token: token(5) });
    const r = await como(clienteA).post("/api/cotizaciones/solicitudes", {
      plantId: A, titulo: "Cambio de filtro", descripcion: "Filtro tapado"
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await esperarNotificaciones();
    assert.deepEqual(pushEnviados.map((m) => m.to), [token(5)]);
    assert.equal(pushEnviados[0].data.tipo, "solicitud");
  });
});

describe("Envío a Expo", () => {
  it("manda en lotes de 100 y borra los tokens DeviceNotRegistered", async () => {
    await como(otroCliente).post("/api/notificaciones/dispositivos", { token: token("muerto") });
    const fetchOriginal = globalThis.fetch;
    const lotes = [];
    globalThis.fetch = async (url, opciones) => {
      const mensajes = JSON.parse(opciones.body);
      lotes.push({ url, cantidad: mensajes.length });
      return {
        ok: true,
        json: async () => ({
          data: mensajes.map((m) => m.to === token("muerto")
            ? { status: "error", details: { error: "DeviceNotRegistered" } }
            : { status: "ok", id: "x" })
        })
      };
    };
    try {
      const mensajes = Array.from({ length: 150 }, (_, i) => ({ to: token(`t${i}`), title: "t", body: "b" }));
      mensajes.push({ to: token("muerto"), title: "t", body: "b" }, { to: "no-es-token", title: "t", body: "b" });
      const resultado = await enviarOriginal(mensajes);
      assert.deepEqual(lotes.map((l) => l.cantidad), [100, 51]);
      assert.match(lotes[0].url, /exp\.host/);
      assert.deepEqual(resultado, { enviados: 150, fallidos: 1, tokensBorrados: 1 });
      assert.deepEqual(await dispositivosDe(otroCliente), []);
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("un error de red no lanza: cuenta los mensajes como fallidos", async () => {
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("sin red"); };
    const errorOriginal = console.error;
    console.error = () => {};
    try {
      const resultado = await enviarOriginal([{ to: token(9), title: "t", body: "b" }]);
      assert.deepEqual(resultado, { enviados: 0, fallidos: 1, tokensBorrados: 0 });
    } finally {
      globalThis.fetch = fetchOriginal;
      console.error = errorOriginal;
    }
  });
});
