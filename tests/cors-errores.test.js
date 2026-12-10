// CORS, cabeceras de seguridad, 404, JSON inválido y tamaño máximo (entorno de prueba)
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import { prepararBD, cerrarBD, crearUsuario } from "./helpers/bd.js";
import app from "../app.js";

const PERMITIDO = "https://infraexpert.cl";
const AJENO = "https://sitio-malicioso.example";

let superadmin, tecnico;
before(async () => {
  await prepararBD();
  superadmin = await crearUsuario("superadmin");
  tecnico = await crearUsuario("tecnico");
});
after(cerrarBD);

describe("CORS", () => {
  it("origen permitido: refleja el origen con credenciales", async () => {
    const r = await request(app).get("/api/health").set("Origin", PERMITIDO);
    assert.equal(r.headers["access-control-allow-origin"], PERMITIDO);
    assert.equal(r.headers["access-control-allow-credentials"], "true");
    assert.match(r.headers.vary, /Origin/);
  });

  it("origen no listado: sin Access-Control-Allow-Origin", async () => {
    const r = await request(app).get("/api/health").set("Origin", AJENO);
    assert.equal(r.headers["access-control-allow-origin"], undefined);
    assert.equal(r.headers["access-control-allow-credentials"], undefined);
  });

  it("CORS_ESTRICTO=false refleja cualquier origen (salida de emergencia)", async () => {
    process.env.CORS_ESTRICTO = "false";
    try {
      const r = await request(app).get("/api/health").set("Origin", AJENO);
      assert.equal(r.headers["access-control-allow-origin"], AJENO);
    } finally {
      delete process.env.CORS_ESTRICTO;
    }
  });

  it("preflight OPTIONS responde 200 con métodos y cabeceras (también en subida de fotos)", async () => {
    for (const url of ["/api/incidencias", "/api/incidencias/1/fotos"]) {
      const r = await request(app).options(url)
        .set("Origin", PERMITIDO)
        .set("Access-Control-Request-Method", "POST");
      assert.equal(r.status, 200, url);
      assert.equal(r.headers["access-control-allow-origin"], PERMITIDO, url);
      assert.match(r.headers["access-control-allow-methods"], /PATCH/);
      assert.match(r.headers["access-control-allow-headers"], /Authorization/);
      assert.match(r.headers["access-control-allow-headers"], /Idempotency-Key/, "la web también puede mandar Idempotency-Key");
    }
  });
});

describe("Cabeceras y errores", () => {
  it("sin x-powered-by y con cabeceras de helmet; sin HSTS fuera de producción", async () => {
    const r = await request(app).get("/");
    assert.equal(r.headers["x-powered-by"], undefined);
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.ok(r.headers["content-security-policy"]);
    assert.equal(r.headers["strict-transport-security"], undefined);
  });

  it("ruta inexistente → 404 JSON", async () => {
    const r = await request(app).get("/api/no-existe");
    assert.equal(r.status, 404);
    assert.equal(r.body.success, false);
  });

  it("JSON mal formado → 400", async () => {
    const r = await request(app).post("/api/auth/iniciar-sesion")
      .set("Content-Type", "application/json").send('{"email": ');
    assert.equal(r.status, 400);
    assert.equal(r.body.message, "JSON inválido");
  });

  it("cuerpo de más de 2 MB → 413", async () => {
    const r = await request(app).post("/api/contact/send")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ mensaje: "x".repeat(2.5 * 1024 * 1024) }));
    assert.equal(r.status, 413);
  });

  it("health público solo informa estado", async () => {
    const r = await request(app).get("/api/health");
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ["database", "status", "success", "timestamp"]);
  });

  it("/api/config y /api/email-status: solo superadmin", async () => {
    for (const url of ["/api/config", "/api/email-status"]) {
      assert.equal((await request(app).get(url)).status, 401, url);
      assert.equal((await request(app).get(url).set("Authorization", `Bearer ${tecnico.token}`)).status, 403, url);
      assert.equal((await request(app).get(url).set("Authorization", `Bearer ${superadmin.token}`)).status, 200, url);
    }
  });
});
