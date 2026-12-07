// Rate limit global de /api: por usuario con JWT válido, por IP sin él.
// Los límites se bajan por entorno ANTES de cargar la app (cada archivo de test
// corre en su propio proceso, así que no afecta a los demás).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import { prepararBD, cerrarBD, crearUsuario } from "./helpers/bd.js";

process.env.RATE_LIMIT_USUARIO_MAX = "5";
process.env.RATE_LIMIT_IP_MAX = "3";
const { default: app } = await import("../app.js");

let tecnico, cliente, otro;
before(async () => {
  await prepararBD();
  tecnico = await crearUsuario("tecnico");
  cliente = await crearUsuario("cliente");
  otro = await crearUsuario("cliente");
});
after(cerrarBD);

const conToken = (u) => request(app).get("/api/plantas").set("Authorization", `Bearer ${u.token}`);

describe("Rate limit por usuario", () => {
  it("cada usuario tiene su propio cupo aunque compartan IP", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await conToken(tecnico);
      assert.notEqual(r.status, 429, `petición ${i + 1} del técnico`);
      assert.equal(r.headers["ratelimit-limit"], "5");
    }
    const bloqueada = await conToken(tecnico);
    assert.equal(bloqueada.status, 429);
    assert.equal(bloqueada.body.success, false);
    assert.match(bloqueada.body.message, /tu cuenta/);

    // Otro usuario desde la misma IP sigue pudiendo trabajar
    assert.notEqual((await conToken(cliente)).status, 429);
  });

  it("sin token se cuenta por IP, con su propio límite", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await request(app).get("/api/plantas");
      assert.equal(r.status, 401, `petición anónima ${i + 1}`);
    }
    const bloqueada = await request(app).get("/api/plantas");
    assert.equal(bloqueada.status, 429);
    assert.match(bloqueada.body.message, /IP/);

    // El cupo por IP agotado no bloquea a un usuario autenticado de esa IP
    assert.notEqual((await conToken(otro)).status, 429);
  });

  it("un token con firma inválida no da cupo de usuario: cae en el de la IP", async () => {
    const falso = otro.token.slice(0, -4) + "AAAA";
    const r = await request(app).get("/api/plantas").set("Authorization", `Bearer ${falso}`);
    assert.equal(r.status, 429, "la IP ya agotó su cupo en el test anterior");
  });
});
