// Subida de fotos: rol, planta, tipo de archivo (extensión, mimetype y firma real) y limpieza de temporales
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import request from "supertest";
import "./helpers/correo.js";
import {
  prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta,
  crearIncidencia, crearMantenimiento, consultar
} from "./helpers/bd.js";
import app from "../app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR_UPLOADS = path.join(__dirname, "../uploads");

// PNG mínimo válido (1x1) y un archivo de texto disfrazado de PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const FALSO_PNG = Buffer.from("<?php echo 'no soy una imagen'; ?>\n".repeat(3));

const temporales = () => ["incidencias", "mantenimientos"]
  .flatMap((d) => (fs.existsSync(path.join(DIR_UPLOADS, d)) ? fs.readdirSync(path.join(DIR_UPLOADS, d)) : []));
// El middleware borra los temporales al cerrar la respuesta (de forma asíncrona)
const esperarLimpieza = async () => {
  for (let i = 0; i < 20 && temporales().length > 0; i++) await new Promise((r) => setTimeout(r, 25));
  return temporales();
};

let A, B, tecnicoA, clienteA, incA, incB, mantA, mantB;

before(async () => {
  await prepararBD();
  A = await crearPlanta("A");
  B = await crearPlanta("B");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  const tecnicoB = await crearUsuario("tecnico");
  await asignarPlanta(tecnicoA.id, A);
  await asignarPlanta(clienteA.id, A);
  await asignarPlanta(tecnicoB.id, B);
  incA = await crearIncidencia(A, tecnicoA.id);
  incB = await crearIncidencia(B, tecnicoB.id);
  mantA = await crearMantenimiento(A, tecnicoA.id);
  mantB = await crearMantenimiento(B, tecnicoB.id);
});
after(cerrarBD);

const subir = (usuario, url, archivos, campos = { tipo: "antes" }) => {
  let req = request(app).post(url).set("Authorization", `Bearer ${usuario.token}`);
  for (const [k, v] of Object.entries(campos)) req = req.field(k, v);
  for (const a of archivos) req = req.attach("fotos", a.buffer, { filename: a.nombre, contentType: a.tipo });
  return req;
};
const png = (nombre = "foto.png") => ({ buffer: PNG, nombre, tipo: "image/png" });

const fotosDe = async (tabla, columna, id) =>
  consultar(`SELECT tipo, LENGTH(datos_imagen) AS bytes FROM ${tabla} WHERE ${columna} = ?`, [id]);

describe("Fotos de incidencias", () => {
  const url = (id) => `/api/incidencias/${id}/fotos`;

  it("guarda una imagen válida en la BD y borra el temporal", async () => {
    const r = await subir(tecnicoA, url(incA), [png(), png("otra.png")]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const fotos = await fotosDe("incidencia_fotos", "incidencia_id", incA);
    assert.equal(fotos.length, 2);
    assert.equal(Number(fotos[0].bytes), PNG.length);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("rechaza un archivo que no es imagen aunque diga .png e image/png", async () => {
    const r = await subir(tecnicoA, url(incA), [png(), { buffer: FALSO_PNG, nombre: "x.png", tipo: "image/png" }]);
    assert.equal(r.status, 400);
    assert.equal((await fotosDe("incidencia_fotos", "incidencia_id", incA)).length, 2, "no debe guardar ninguna del lote");
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("rechaza extensiones o mimetypes que no son de imagen", async () => {
    const r1 = await subir(tecnicoA, url(incA), [{ buffer: PNG, nombre: "script.js", tipo: "image/png" }]);
    assert.equal(r1.status, 400);
    const r2 = await subir(tecnicoA, url(incA), [{ buffer: PNG, nombre: "foto.png", tipo: "text/html" }]);
    assert.equal(r2.status, 400);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("rechaza más de 10 archivos", async () => {
    const r = await subir(tecnicoA, url(incA), Array.from({ length: 11 }, (_, i) => png(`f${i}.png`)));
    assert.equal(r.status, 400);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("sin archivos o con tipo inválido responde 400", async () => {
    const sinArchivos = await subir(tecnicoA, url(incA), []);
    assert.equal(sinArchivos.status, 400);
    const tipoInvalido = await subir(tecnicoA, url(incA), [png()], { tipo: "durante" });
    assert.equal(tipoInvalido.status, 400, JSON.stringify(tipoInvalido.body));
    const sinTipo = await subir(tecnicoA, url(incA), [png()], {});
    assert.equal(sinTipo.status, 400, JSON.stringify(sinTipo.body));
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("técnico no sube a una incidencia de otra planta; cliente no sube", async () => {
    assert.equal((await subir(tecnicoA, url(incB), [png()])).status, 403);
    assert.equal((await subir(clienteA, url(incA), [png()])).status, 403);
    assert.equal((await fotosDe("incidencia_fotos", "incidencia_id", incB)).length, 0);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("las fotos subidas no se sirven como estáticos públicos", async () => {
    const r = await request(app).get("/uploads/incidencias/cualquiera.png");
    assert.equal(r.status, 404);
  });
});

describe("Fotos de mantenimientos", () => {
  const url = (id) => `/api/mantenimientos/${id}/fotos`;

  it("guarda una imagen válida y borra el temporal", async () => {
    const r = await subir(tecnicoA, url(mantA), [png()]);
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    assert.equal((await fotosDe("mantenimiento_fotos", "mantenimiento_id", mantA)).length, 1);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("rechaza archivos que no son imagen con 400 (no 500)", async () => {
    const r1 = await subir(tecnicoA, url(mantA), [{ buffer: FALSO_PNG, nombre: "x.png", tipo: "image/png" }]);
    assert.equal(r1.status, 400);
    const r2 = await subir(tecnicoA, url(mantA), [{ buffer: PNG, nombre: "x.exe", tipo: "application/octet-stream" }]);
    assert.equal(r2.status, 400, JSON.stringify(r2.body));
    const r3 = await subir(tecnicoA, url(mantA), Array.from({ length: 11 }, (_, i) => png(`f${i}.png`)));
    assert.equal(r3.status, 400, JSON.stringify(r3.body));
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("técnico no sube a un mantenimiento de otra planta", async () => {
    assert.equal((await subir(tecnicoA, url(mantB), [png()])).status, 403);
    assert.equal((await fotosDe("mantenimiento_fotos", "mantenimiento_id", mantB)).length, 0);
  });

  it("completar con fotos adjuntas las guarda como 'despues' y no deja temporales", async () => {
    const antes = (await fotosDe("mantenimiento_fotos", "mantenimiento_id", mantA)).length;
    const r = await subir(tecnicoA, `/api/mantenimientos/${mantA}/completar`, [png("despues.png")], {
      resumenTrabajo: "Listo",
      materiales: JSON.stringify([{ material_nombre: "Filtro", cantidad: 1, unidad: "u" }])
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.fotosGuardadas, 1);
    const fotos = await fotosDe("mantenimiento_fotos", "mantenimiento_id", mantA);
    assert.equal(fotos.length, antes + 1);
    assert.ok(fotos.some((f) => f.tipo === "despues"));
    assert.equal(r.body.mantenimiento.materiales.length, 1);
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("completar con un archivo que no es imagen → 400 y no completa", async () => {
    const otro = await crearMantenimiento(A, tecnicoA.id);
    const r = await subir(tecnicoA, `/api/mantenimientos/${otro}/completar`,
      [{ buffer: FALSO_PNG, nombre: "x.png", tipo: "image/png" }], { resumenTrabajo: "Listo" });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    const [fila] = await consultar("SELECT estado FROM mantenimientos WHERE id = ?", [otro]);
    assert.notEqual(fila.estado, "completado");
    assert.deepEqual(await esperarLimpieza(), []);
  });

  it("ruta_archivo de las fotos apunta a la url que sirve la imagen", async () => {
    const r = await subir(tecnicoA, url(mantA), [png()]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const foto = r.body.fotos[0];
    assert.equal(foto.ruta_archivo, `/api/mantenimientos/${mantA}/fotos/${foto.id}`);
    assert.equal(foto.url, foto.ruta_archivo);
    const completo = await request(app).get(`/api/mantenimientos/${mantA}/completo`).set("Authorization", `Bearer ${tecnicoA.token}`);
    for (const f of completo.body.mantenimiento.fotos) assert.equal(f.ruta_archivo, f.url);
    const img = await request(app).get(foto.ruta_archivo).set("Authorization", `Bearer ${tecnicoA.token}`);
    assert.equal(img.status, 200);
  });
});
