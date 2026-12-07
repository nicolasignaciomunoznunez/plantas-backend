// Configuración para desplegar con frontend en otro dominio (Render + Vercel/Netlify):
// cookie SameSite=None; Secure, orígenes CORS desde el entorno y límite de fotos.
// Las variables se fijan ANTES de importar la app (cada archivo corre en su propio proceso).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import "./helpers/correo.js";
import { prepararBD, cerrarBD, crearUsuario, PASSWORD } from "./helpers/bd.js";

process.env.COOKIE_SAMESITE = "none";
process.env.CORS_ORIGINS = " https://mi-frontend.vercel.app/ , https://otro.netlify.app";
process.env.MAX_FOTO_MB = "5";
const { default: app } = await import("../app.js");
const { TAMANO_MAXIMO_FOTO } = await import("../utils/archivos.js");

let cliente, superadmin;
before(async () => {
  await prepararBD();
  cliente = await crearUsuario("cliente");
  superadmin = await crearUsuario("superadmin");
});
after(cerrarBD);

describe("Despliegue en dominios separados", () => {
  it("con COOKIE_SAMESITE=none la cookie es SameSite=None y Secure (aun fuera de producción)", async () => {
    const r = await request(app).post("/api/auth/iniciar-sesion").send({ email: cliente.email, password: PASSWORD });
    assert.equal(r.status, 200);
    const cookie = r.headers["set-cookie"].join(";");
    assert.match(cookie, /token=.*HttpOnly/i);
    assert.match(cookie, /SameSite=None/i);
    assert.match(cookie, /Secure/i);
  });

  it("al cerrar sesión la cookie se borra con las mismas opciones", async () => {
    const r = await request(app).post("/api/auth/cerrar-sesion").set("Authorization", `Bearer ${cliente.token}`);
    const cookie = r.headers["set-cookie"].join(";");
    assert.match(cookie, /token=;/);
    assert.match(cookie, /SameSite=None/i);
    assert.match(cookie, /Secure/i);
  });

  it("CORS_ORIGINS agrega orígenes (sin espacios ni barra final)", async () => {
    for (const origen of ["https://mi-frontend.vercel.app", "https://otro.netlify.app"]) {
      const r = await request(app).options("/api/plantas").set("Origin", origen);
      assert.equal(r.headers["access-control-allow-origin"], origen);
      assert.equal(r.headers["access-control-allow-credentials"], "true");
    }
  });

  it("un origen no listado sigue sin recibir CORS", async () => {
    const r = await request(app).options("/api/plantas").set("Origin", "https://ajeno.example");
    assert.equal(r.headers["access-control-allow-origin"], undefined);
  });

  it("/api/config muestra la IP con que la API ve al cliente (para ajustar TRUST_PROXY)", async () => {
    const r = await request(app).get("/api/config").set("Authorization", `Bearer ${superadmin.token}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.api.ipCliente);
  });

  it("MAX_FOTO_MB fija el tamaño máximo por foto", () => {
    assert.equal(TAMANO_MAXIMO_FOTO, 5 * 1024 * 1024);
  });
});
