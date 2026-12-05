// Atajos para hacer peticiones autenticadas y leer respuestas
import assert from "node:assert/strict";
import request from "supertest";
import app from "../../app.js";

// Peticiones con el token del usuario en Authorization: Bearer
export const como = (usuario) => {
  const auth = (r) => r.set("Authorization", `Bearer ${usuario.token}`);
  return {
    get: (url) => auth(request(app).get(url)),
    post: (url, body = {}) => auth(request(app).post(url)).send(body),
    put: (url, body = {}) => auth(request(app).put(url)).send(body),
    patch: (url, body = {}) => auth(request(app).patch(url)).send(body),
    delete: (url) => auth(request(app).delete(url))
  };
};

// Primer arreglo que aparezca en la respuesta (cada controlador usa su propia clave)
export const lista = (body) => {
  const arreglo = Object.values(body).find(Array.isArray);
  assert.ok(arreglo, `La respuesta no trae una lista: ${JSON.stringify(body).slice(0, 200)}`);
  return arreglo;
};

// Descarga binaria (PDF): devuelve la respuesta con body como Buffer
export const descargar = (usuario, url) =>
  request(app)
    .get(url)
    .set("Authorization", `Bearer ${usuario.token}`)
    .buffer(true)
    .parse((res, cb) => {
      const partes = [];
      res.on("data", (c) => partes.push(c));
      res.on("end", () => cb(null, Buffer.concat(partes)));
    });

export const esPDF = (r) => {
  assert.equal(r.status, 200, `status ${r.status}: ${r.body?.toString?.().slice(0, 200)}`);
  assert.match(r.headers["content-type"], /application\/pdf/);
  assert.equal(r.body.subarray(0, 5).toString(), "%PDF-");
};
