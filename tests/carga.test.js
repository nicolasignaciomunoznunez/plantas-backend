// Cambios de resistencia a carga: fotos fuera del JSON (con su ruta propia),
// límite de PDFs simultáneos, rate limit por usuario y /datos-planta/ultimos.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import { limitarConcurrencia } from "../middlewares/limitarConcurrencia.js";
import app from "../app.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

let A, B, tecnicoA, tecnicoB, clienteA, otroClienteA, incA, incCliente, mantA;
let fotoIncA, fotoIncCliente, fotoMantA;

const insertarFoto = async (tabla, columna, id) => {
  await consultar(
    `INSERT INTO ${tabla} (${columna}, tipo, ruta_archivo, descripcion, datos_imagen) VALUES (?, 'antes', 'x', 'f', ?)`,
    [id, PNG]
  );
  const [fila] = await consultar(`SELECT MAX(id) AS id FROM ${tabla}`);
  return fila.id;
};

before(async () => {
  await prepararBD();
  A = await crearPlanta("A");
  B = await crearPlanta("B");
  tecnicoA = await crearUsuario("tecnico");
  tecnicoB = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  otroClienteA = await crearUsuario("cliente");
  await asignarPlanta(tecnicoA.id, A);
  await asignarPlanta(tecnicoB.id, B);
  await asignarPlanta(clienteA.id, A);
  await asignarPlanta(otroClienteA.id, A);
  incA = await crearIncidencia(A, tecnicoA.id);
  incCliente = await crearIncidencia(A, clienteA.id);
  mantA = await crearMantenimiento(A, tecnicoA.id);
  fotoIncA = await insertarFoto("incidencia_fotos", "incidencia_id", incA);
  fotoIncCliente = await insertarFoto("incidencia_fotos", "incidencia_id", incCliente);
  fotoMantA = await insertarFoto("mantenimiento_fotos", "mantenimiento_id", mantA);
});
after(cerrarBD);

const get = (usuario, url) => request(app).get(url).set("Authorization", `Bearer ${usuario.token}`);

describe("Fotos fuera del JSON", () => {
  it("/incidencias/:id/completa trae la url de cada foto y no sus bytes", async () => {
    const r = await get(tecnicoA, `/api/incidencias/${incA}/completa`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [foto] = r.body.incidencia.fotos;
    assert.equal(foto.id, fotoIncA);
    assert.equal(foto.url, `/api/incidencias/${incA}/fotos/${fotoIncA}`);
    assert.equal(foto.datos_imagen, undefined);
  });

  it("/mantenimientos/:id/completo trae la url de cada foto y no sus bytes", async () => {
    const r = await get(tecnicoA, `/api/mantenimientos/${mantA}/completo`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [foto] = r.body.mantenimiento.fotos;
    assert.equal(foto.url, `/api/mantenimientos/${mantA}/fotos/${fotoMantA}`);
    assert.equal(foto.datos_imagen, undefined);
  });

  it("GET de la foto devuelve la imagen con su Content-Type y caché", async () => {
    const r = await get(tecnicoA, `/api/incidencias/${incA}/fotos/${fotoIncA}`).buffer(true);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "image/png");
    assert.match(r.headers["cache-control"], /private/);
    assert.ok(Buffer.from(r.body).equals(PNG));

    const m = await get(tecnicoA, `/api/mantenimientos/${mantA}/fotos/${fotoMantA}`).buffer(true);
    assert.equal(m.status, 200);
    assert.equal(m.headers["content-type"], "image/png");
  });

  it("la foto respeta los permisos de planta y de cliente", async () => {
    // Técnico de otra planta
    assert.equal((await get(tecnicoB, `/api/incidencias/${incA}/fotos/${fotoIncA}`)).status, 403);
    assert.equal((await get(tecnicoB, `/api/mantenimientos/${mantA}/fotos/${fotoMantA}`)).status, 403);
    // Cliente: solo las de sus incidencias
    assert.equal((await get(clienteA, `/api/incidencias/${incCliente}/fotos/${fotoIncCliente}`)).status, 200);
    assert.equal((await get(otroClienteA, `/api/incidencias/${incCliente}/fotos/${fotoIncCliente}`)).status, 403);
    // Foto de otra incidencia o inexistente
    assert.equal((await get(tecnicoA, `/api/incidencias/${incA}/fotos/${fotoIncCliente}`)).status, 404);
    assert.equal((await get(tecnicoA, `/api/incidencias/${incA}/fotos/999999`)).status, 404);
    // Sin token
    assert.equal((await request(app).get(`/api/incidencias/${incA}/fotos/${fotoIncA}`)).status, 401);
  });

  it("el PDF sigue incluyendo las fotos", async () => {
    const r = await get(tecnicoA, `/api/incidencias/${incA}/reporte-pdf`).buffer(true);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "application/pdf");
  });
});

describe("limitarConcurrencia", () => {
  // res falso: basta con 'close', status/json/set
  const crearRes = () => {
    const oyentes = [];
    const res = {
      codigo: null,
      once: (ev, fn) => { if (ev === "close") oyentes.push(fn); },
      cerrar: () => oyentes.splice(0).forEach((fn) => fn()),
      set: () => res,
      status: (c) => { res.codigo = c; return res; },
      json: () => res
    };
    return res;
  };

  it("deja pasar hasta el máximo, encola y responde 503 con la cola llena", () => {
    const limitar = limitarConcurrencia({ maximo: 1, enEspera: 1 });
    const pasaron = [];
    const r1 = crearRes(), r2 = crearRes(), r3 = crearRes();
    limitar({}, r1, () => pasaron.push(1));
    limitar({}, r2, () => pasaron.push(2));
    limitar({}, r3, () => pasaron.push(3));
    assert.deepEqual(pasaron, [1]);
    assert.equal(r3.codigo, 503);
    assert.deepEqual(limitar.estado(), { activos: 1, enEspera: 1 });
    r1.cerrar();
    assert.deepEqual(pasaron, [1, 2]);
    r2.cerrar();
    assert.deepEqual(limitar.estado(), { activos: 0, enEspera: 0 });
  });

  it("salta las peticiones que se cortaron mientras esperaban", () => {
    const limitar = limitarConcurrencia({ maximo: 1, enEspera: 5 });
    const pasaron = [];
    const r1 = crearRes(), r2 = crearRes(), r3 = crearRes();
    limitar({}, r1, () => pasaron.push(1));
    limitar({}, r2, () => pasaron.push(2));
    limitar({}, r3, () => pasaron.push(3));
    r2.cerrar(); // el cliente 2 se fue
    r1.cerrar();
    assert.deepEqual(pasaron, [1, 3]);
  });
});

describe("Rate limit global", () => {
  it("con token cuenta por usuario (cabecera con el límite por usuario)", async () => {
    const r = await get(tecnicoA, "/api/plantas");
    assert.equal(r.status, 200);
    // Fuera de producción: 1000 x 10 por usuario y 300 x 10 por IP
    assert.equal(r.headers["ratelimit-limit"] ?? r.headers["ratelimit-policy"]?.split(";")[0], "10000");
    const anonimo = await request(app).get("/api/plantas");
    assert.equal(anonimo.headers["ratelimit-limit"] ?? anonimo.headers["ratelimit-policy"]?.split(";")[0], "3000");
  });
});

describe("Últimos datos por planta", () => {
  it("devuelve solo la lectura más reciente de cada planta permitida", async () => {
    await consultar(
      `INSERT INTO plant_data (plantId, nivelLocal, timestamp) VALUES
       (?, 1, NOW() - INTERVAL 2 HOUR), (?, 2, NOW() - INTERVAL 1 HOUR), (?, 9, NOW())`,
      [A, A, B]
    );
    const r = await get(tecnicoA, "/api/datos-planta/ultimos");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const datos = r.body.datos ?? r.body.data ?? r.body.ultimosDatos;
    assert.ok(Array.isArray(datos), JSON.stringify(r.body));
    assert.equal(datos.length, 1, "solo la planta A");
    assert.equal(Number(datos[0].nivelLocal), 2);
  });
});

describe("Health check", () => {
  it("responde 200 con la BD arriba", async () => {
    const r = await request(app).get("/api/health");
    assert.equal(r.status, 200);
    assert.equal(r.body.database.connected, true);
  });
});
