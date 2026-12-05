// Comportamiento con NODE_ENV=production: errores 5xx genéricos, HSTS y cookie Secure.
// app.js decide el modo al cargarse, así que se importa DESPUÉS de cambiar NODE_ENV
// (cada archivo de test corre en su propio proceso).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import { prepararBD, cerrarBD, crearUsuario, PASSWORD } from "./helpers/bd.js";
import { Planta } from "../models/plantaModel.js";

process.env.NODE_ENV = "production";
const { default: app } = await import("../app.js");

let superadmin, cliente;
before(async () => {
  await prepararBD();
  superadmin = await crearUsuario("superadmin");
  cliente = await crearUsuario("cliente");
});
after(cerrarBD);

describe("Producción", () => {
  it("un 500 con detalles de MySQL se reescribe a un mensaje genérico", async () => {
    const original = Planta.obtenerTodas;
    Planta.obtenerTodas = async () => {
      throw new Error("Error al obtener plantas: ER_NO_SUCH_TABLE: Table 'infraexpertdb.plants' doesn't exist");
    };
    try {
      const r = await request(app).get("/api/plantas").set("Authorization", `Bearer ${superadmin.token}`);
      assert.equal(r.status, 500);
      assert.deepEqual(r.body, { success: false, message: "Error interno del servidor. Intenta nuevamente más tarde." });
      assert.doesNotMatch(JSON.stringify(r.body), /ER_|infraexpertdb|Table/);
    } finally {
      Planta.obtenerTodas = original;
    }
  });

  it("los 4xx conservan su mensaje", async () => {
    const r = await request(app).post("/api/auth/iniciar-sesion").send({ email: cliente.email, password: "incorrecta" });
    assert.ok(r.status >= 400 && r.status < 500);
    assert.notEqual(r.body.message, "Error interno del servidor. Intenta nuevamente más tarde.");
  });

  it("HSTS activo sin includeSubDomains", async () => {
    const r = await request(app).get("/");
    assert.match(r.headers["strict-transport-security"], /max-age=15552000/);
    assert.doesNotMatch(r.headers["strict-transport-security"], /includeSubDomains/i);
  });

  it("la cookie de sesión es HttpOnly, Secure y SameSite=Strict", async () => {
    const r = await request(app).post("/api/auth/iniciar-sesion").send({ email: cliente.email, password: PASSWORD });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cookie = r.headers["set-cookie"].find((c) => c.startsWith("token="));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Strict/);
  });
});
