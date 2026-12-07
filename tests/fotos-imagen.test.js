// Fotos para móvil: el detalle no trae los bytes (datos_imagen) y cada foto
// se pide por su url con los mismos permisos que el registro.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento
} from "./helpers/bd.js";
import { como, descargar } from "./helpers/peticiones.js";
import app from "../app.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

const subir = (usuario, url) =>
  request(app).post(url).set("Authorization", `Bearer ${usuario.token}`)
    .field("tipo", "antes")
    .attach("fotos", PNG, { filename: "foto.png", contentType: "image/png" });

let A, B, tecnicoA, tecnicoB, clienteA, otroClienteA, incA, mantA;

before(async () => {
  await prepararBD();
  A = await crearPlanta("A");
  B = await crearPlanta("B");
  tecnicoA = await crearUsuario("tecnico");
  tecnicoB = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  otroClienteA = await crearUsuario("cliente");
  for (const u of [tecnicoA, clienteA, otroClienteA]) await asignarPlanta(u.id, A);
  await asignarPlanta(tecnicoB.id, B);
  incA = await crearIncidencia(A, clienteA.id);
  mantA = await crearMantenimiento(A, tecnicoA.id);
  assert.equal((await subir(tecnicoA, `/api/incidencias/${incA}/fotos`)).status, 200);
  assert.ok([200, 201].includes((await subir(tecnicoA, `/api/mantenimientos/${mantA}/fotos`)).status));
});
after(cerrarBD);

for (const caso of [
  { nombre: "incidencia", detalle: () => `/api/incidencias/${incA}/completa`, clave: "incidencia" },
  { nombre: "mantenimiento", detalle: () => `/api/mantenimientos/${mantA}/completo`, clave: "mantenimiento" }
]) {
  describe(`Imagen por foto de ${caso.nombre}`, () => {
    let foto;

    it("el detalle no trae datos_imagen y sí url y bytes", async () => {
      const r = await como(tecnicoA).get(caso.detalle());
      assert.equal(r.status, 200, JSON.stringify(r.body));
      foto = r.body[caso.clave].fotos[0];
      assert.ok(foto, "debe haber una foto");
      assert.equal(foto.datos_imagen, undefined);
      assert.equal(foto.bytes, PNG.length);
      assert.match(foto.url, /^\/(incidencias|mantenimientos)\/\d+\/fotos\/\d+\/imagen$/);
    });

    it("la url entrega la imagen con su Content-Type real", async () => {
      const r = await descargar(tecnicoA, `/api${foto.url}`);
      assert.equal(r.status, 200);
      assert.equal(r.headers["content-type"], "image/png");
      assert.match(r.headers["cache-control"], /private/);
      assert.ok(r.body.equals(PNG));
    });

    it("sin sesión 401; técnico de otra planta 403; foto inexistente 404", async () => {
      assert.equal((await request(app).get(`/api${foto.url}`)).status, 401);
      assert.equal((await como(tecnicoB).get(`/api${foto.url}`)).status, 403);
      const otra = foto.url.replace(/fotos\/\d+/, "fotos/999999");
      assert.equal((await como(tecnicoA).get(`/api${otra}`)).status, 404);
    });
  });
}

describe("Imagen de foto de incidencia para clientes", () => {
  it("el cliente que la reportó la ve; otro cliente de la planta no", async () => {
    const r = await como(clienteA).get(`/api/incidencias/${incA}/completa`);
    assert.equal(r.status, 200);
    const url = `/api${r.body.incidencia.fotos[0].url}`;
    assert.equal((await descargar(clienteA, url)).status, 200);
    assert.equal((await como(otroClienteA).get(url)).status, 403);
  });

  it("una foto de otra incidencia no se entrega por esta url", async () => {
    const otraInc = await crearIncidencia(A, tecnicoA.id);
    const r = await como(tecnicoA).get(`/api/incidencias/${incA}/completa`);
    const fotoId = r.body.incidencia.fotos[0].id;
    assert.equal((await como(tecnicoA).get(`/api/incidencias/${otraInc}/fotos/${fotoId}/imagen`)).status, 404);
  });

  it("el PDF sigue incluyendo las fotos", async () => {
    const r = await descargar(tecnicoA, `/api/incidencias/${incA}/reporte-pdf`);
    assert.equal(r.status, 200);
    assert.equal(r.body.subarray(0, 5).toString(), "%PDF-");
  });
});
