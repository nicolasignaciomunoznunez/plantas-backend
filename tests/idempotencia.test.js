// Idempotency-Key: los reintentos de la app móvil (cola offline) no duplican registros
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta, crearMantenimiento, consultar
} from "./helpers/bd.js";
import { como } from "./helpers/peticiones.js";
import app from "../app.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

let A, tecnicoA, otroTecnicoA, clienteA, mantA;
let n = 0;
const nuevaClave = () => `clave-prueba-${Date.now()}-${++n}`;
const conClave = (usuario, url, body, clave) =>
  request(app).post(url).set("Authorization", `Bearer ${usuario.token}`).set("Idempotency-Key", clave).send(body);
const contar = async (tabla, where = "1=1", params = []) =>
  Number((await consultar(`SELECT COUNT(*) AS n FROM ${tabla} WHERE ${where}`, params))[0].n);

before(async () => {
  await prepararBD();
  A = await crearPlanta("A");
  tecnicoA = await crearUsuario("tecnico");
  otroTecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  for (const u of [tecnicoA, otroTecnicoA, clienteA]) await asignarPlanta(u.id, A);
  mantA = await crearMantenimiento(A, tecnicoA.id);
});
after(cerrarBD);

describe("Idempotency-Key", () => {
  it("un reintento con la misma clave devuelve la misma respuesta y no duplica", async () => {
    const clave = nuevaClave();
    const body = { plantId: A, titulo: "Fuga", descripcion: "Fuga en la sala de bombas" };
    const r1 = await conClave(clienteA, "/api/incidencias", body, clave);
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    const r2 = await conClave(clienteA, "/api/incidencias", body, clave);
    assert.equal(r2.status, r1.status);
    assert.deepEqual(r2.body, r1.body);
    assert.equal(r2.headers["idempotent-replayed"], "true");
    assert.equal(await contar("incidencias", "titulo = ?", ["Fuga"]), 1);
  });

  it("sin la cabecera todo funciona como antes", async () => {
    const body = { plantId: A, titulo: "Sin clave", descripcion: "x" };
    await como(clienteA).post("/api/incidencias", body);
    await como(clienteA).post("/api/incidencias", body);
    assert.equal(await contar("incidencias", "titulo = ?", ["Sin clave"]), 2);
  });

  it("las claves son por usuario: la misma clave de otro usuario es otra petición", async () => {
    const clave = nuevaClave();
    const body = { plantId: A, nivelLocal: 1.5 };
    assert.equal((await conClave(tecnicoA, "/api/datos-planta", body, clave)).status, 201);
    const r = await conClave(otroTecnicoA, "/api/datos-planta", body, clave);
    assert.equal(r.status, 201);
    assert.equal(r.headers["idempotent-replayed"], undefined);
    assert.equal(await contar("plant_data", "plantId = ?", [A]), 2);
  });

  it("la misma clave en otra ruta responde 422", async () => {
    const clave = nuevaClave();
    await conClave(tecnicoA, `/api/mantenimientos/${mantA}/checklist`, { item: "Revisar bomba" }, clave);
    const r = await conClave(tecnicoA, `/api/mantenimientos/${mantA}/materiales`,
      { materiales: [{ nombre: "Sello", cantidad: 1, unidad: "un" }] }, clave);
    assert.equal(r.status, 422);
  });

  it("una respuesta de error no se guarda: se puede corregir y reintentar con la misma clave", async () => {
    const clave = nuevaClave();
    const r1 = await conClave(clienteA, "/api/incidencias", { plantId: A }, clave);
    assert.equal(r1.status, 400);
    const r2 = await conClave(clienteA, "/api/incidencias", { plantId: A, titulo: "Corregida", descripcion: "x" }, clave);
    assert.equal(r2.status, 201, JSON.stringify(r2.body));
  });

  it("fotos: el reintento no sube las fotos dos veces", async () => {
    const clave = nuevaClave();
    const subir = () => request(app).post(`/api/mantenimientos/${mantA}/fotos`)
      .set("Authorization", `Bearer ${tecnicoA.token}`)
      .set("Idempotency-Key", clave)
      .field("tipo", "despues")
      .attach("fotos", PNG, { filename: "f.png", contentType: "image/png" });
    const r1 = await subir();
    assert.ok([200, 201].includes(r1.status), JSON.stringify(r1.body));
    const r2 = await subir();
    assert.equal(r2.status, r1.status);
    assert.equal(await contar("mantenimiento_fotos", "mantenimiento_id = ? AND tipo = 'despues'", [mantA]), 1);
  });

  it("una reserva aún en proceso responde 409", async () => {
    const clave = nuevaClave();
    await consultar(
      `INSERT INTO peticiones_idempotentes (usuario_id, clave, ruta) VALUES (?, ?, ?)`,
      [clienteA.id, clave, "POST /api/incidencias"]
    );
    const r = await conClave(clienteA, "/api/incidencias", { plantId: A, titulo: "t", descripcion: "d" }, clave);
    assert.equal(r.status, 409);
  });

  it("una reserva abandonada (proceso caído) se vuelve a procesar", async () => {
    const clave = nuevaClave();
    await consultar(
      `INSERT INTO peticiones_idempotentes (usuario_id, clave, ruta, createdAt) VALUES (?, ?, ?, NOW() - INTERVAL 10 MINUTE)`,
      [clienteA.id, clave, "POST /api/incidencias"]
    );
    const r = await conClave(clienteA, "/api/incidencias", { plantId: A, titulo: "Rescatada", descripcion: "d" }, clave);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });

  it("rechaza claves con formato inválido", async () => {
    const r = await conClave(clienteA, "/api/incidencias", { plantId: A, titulo: "t", descripcion: "d" }, "corta");
    assert.equal(r.status, 400);
  });
});
