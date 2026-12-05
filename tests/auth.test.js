// Registro, verificación OTP, login, reset y cambio de contraseña
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { bandeja, ultimoCodigo, ultimoTokenReset } from "./helpers/correo.js";
import EmailService, { urlRestablecimiento } from "../services/BrevoService.js";
import { prepararBD, cerrarBD, crearUsuario, consultar, PASSWORD } from "./helpers/bd.js";
import app from "../app.js";

before(prepararBD);
after(cerrarBD);

const registrar = (datos) => request(app).post("/api/auth/registrar").send(datos);

describe("Registro", () => {
  it("crea un cliente aunque el body pida otro rol, y guarda el OTP hasheado", async () => {
    const email = "nuevo@pruebas.test";
    const res = await registrar({ email, password: "ClaveSegura1", nombre: "Nuevo", rol: "superadmin" });
    assert.equal(res.status, 201);
    assert.equal(res.body.usuario.rol, "cliente");
    assert.ok(res.body.token);

    const [fila] = await consultar("SELECT rol, isVerified, verificationToken FROM users WHERE email = ?", [email]);
    assert.equal(fila.rol, "cliente");
    assert.equal(fila.isVerified, 0);
    const codigo = ultimoCodigo(email);
    assert.match(codigo, /^\d{6}$/);
    assert.match(fila.verificationToken, /^[a-f0-9]{64}$/);
    assert.notEqual(fila.verificationToken, codigo);
  });

  it("rechaza contraseña corta, email inválido y email duplicado", async () => {
    assert.equal((await registrar({ email: "a@b.cl", password: "corta", nombre: "X" })).status, 400);
    assert.equal((await registrar({ email: "no-es-email", password: "ClaveSegura1", nombre: "X" })).status, 400);
    assert.equal((await registrar({ email: "nuevo@pruebas.test", password: "ClaveSegura1", nombre: "X" })).status, 400);
  });

  it("el token del registro no da acceso hasta verificar el email", async () => {
    const res = await registrar({ email: "sinverificar@pruebas.test", password: "ClaveSegura1", nombre: "SV" });
    const perfil = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${res.body.token}`);
    assert.equal(perfil.status, 403);
    assert.equal(perfil.body.code, "EMAIL_NO_VERIFICADO");

    const verif = await request(app).get("/api/auth/verificar-autenticacion").set("Authorization", `Bearer ${res.body.token}`);
    assert.equal(verif.body.success, false);
  });
});

describe("Verificación OTP", () => {
  it("verifica con el código correcto (por email) y luego permite login", async () => {
    const email = "otp-ok@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "OTP" });

    const loginAntes = await request(app).post("/api/auth/iniciar-sesion").send({ email, password: "ClaveSegura1" });
    assert.equal(loginAntes.status, 403);
    assert.equal(loginAntes.body.code, "EMAIL_NO_VERIFICADO");

    const res = await request(app).post("/api/auth/verificar-email").send({ email, code: ultimoCodigo(email) });
    assert.equal(res.status, 200);
    assert.equal(res.body.usuario.estaVerificado, true);

    const [fila] = await consultar("SELECT isVerified, verificationToken FROM users WHERE email = ?", [email]);
    assert.equal(fila.isVerified, 1);
    assert.equal(fila.verificationToken, null);

    const login = await request(app).post("/api/auth/iniciar-sesion").send({ email, password: "ClaveSegura1" });
    assert.equal(login.status, 200);
    assert.ok(login.body.token);
    assert.match(login.headers["set-cookie"].join(";"), /token=.*HttpOnly/i);
    assert.equal(jwt.decode(login.body.token).usuarioId, login.body.usuario.id);
  });

  it("verifica identificando al usuario por el JWT del registro", async () => {
    const email = "otp-jwt@pruebas.test";
    const reg = await registrar({ email, password: "ClaveSegura1", nombre: "JWT" });
    const res = await request(app).post("/api/auth/verificar-email")
      .set("Authorization", `Bearer ${reg.body.token}`)
      .send({ code: ultimoCodigo(email) });
    assert.equal(res.status, 200);
  });

  it("bloquea el código tras 5 intentos fallidos, aunque luego se acierte", async () => {
    const email = "otp-intentos@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "Intentos" });
    const correcto = ultimoCodigo(email);
    const incorrecto = correcto === "111111" ? "222222" : "111111";

    for (let i = 0; i < 5; i++) {
      const r = await request(app).post("/api/auth/verificar-email").send({ email, code: incorrecto });
      assert.equal(r.status, 400);
    }
    const r = await request(app).post("/api/auth/verificar-email").send({ email, code: correcto });
    assert.equal(r.status, 400);
  });

  it("el código expirado no sirve", async () => {
    const email = "otp-expirado@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "Exp" });
    await consultar("UPDATE users SET verificationTokenExpiresAt = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE email = ?", [email]);
    const r = await request(app).post("/api/auth/verificar-email").send({ email, code: ultimoCodigo(email) });
    assert.equal(r.status, 400);
  });

  it("da el mismo mensaje para email inexistente y código incorrecto", async () => {
    const a = await request(app).post("/api/auth/verificar-email").send({ email: "nadie@pruebas.test", code: "123456" });
    const b = await request(app).post("/api/auth/verificar-email").send({ email: "otp-expirado@pruebas.test", code: "123456" });
    assert.equal(a.status, 400);
    assert.equal(a.body.message, b.body.message);
  });

  it("reenviar código: respuesta genérica, nuevo código y máximo uno cada 60 s", async () => {
    const email = "otp-reenvio@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "Reenvio" });
    const primero = ultimoCodigo(email);
    const enviadosAntes = bandeja.length;

    // Recién registrado: dentro de los 60 s, no se reenvía
    const r1 = await request(app).post("/api/auth/reenviar-codigo").send({ email });
    assert.equal(r1.status, 200);
    assert.equal(bandeja.length, enviadosAntes);

    // Simular que pasó más de un minuto
    await consultar("UPDATE users SET verificationTokenExpiresAt = DATE_SUB(verificationTokenExpiresAt, INTERVAL 2 MINUTE) WHERE email = ?", [email]);
    const r2 = await request(app).post("/api/auth/reenviar-codigo").send({ email });
    assert.equal(r2.status, 200);
    const segundo = ultimoCodigo(email);
    assert.equal(bandeja.length, enviadosAntes + 1);

    // El código viejo ya no vale (salvo que coincida por azar) y el nuevo sí
    if (segundo !== primero) {
      const viejo = await request(app).post("/api/auth/verificar-email").send({ email, code: primero });
      assert.equal(viejo.status, 400);
    }
    const nuevo = await request(app).post("/api/auth/verificar-email").send({ email, code: segundo });
    assert.equal(nuevo.status, 200);

    const inexistente = await request(app).post("/api/auth/reenviar-codigo").send({ email: "nadie@pruebas.test" });
    assert.equal(inexistente.status, 200);
    assert.equal(inexistente.body.message, r1.body.message);
  });
});

// Hace fallar los próximos envíos del código de verificación (como un SMTP mal configurado)
const conEnvioFallido = async (fn) => {
  const original = EmailService.sendVerificationEmail;
  EmailService.sendVerificationEmail = async () => ({ success: false, error: "SMTP caído (prueba)" });
  try {
    return await fn();
  } finally {
    EmailService.sendVerificationEmail = original;
  }
};

describe("Envío fallido del código de verificación", () => {
  it("si el email del registro falla, se puede pedir otro código de inmediato", async () => {
    const email = "fallo-registro@pruebas.test";
    const res = await conEnvioFallido(() => registrar({ email, password: "ClaveSegura1", nombre: "Fallo" }));
    assert.equal(res.status, 201);
    assert.equal(res.body.emailEnviado, false);

    // El código que nunca llegó queda anulado
    const [fila] = await consultar("SELECT verificationToken FROM users WHERE email = ?", [email]);
    assert.equal(fila.verificationToken, null);

    const reenvio = await request(app).post("/api/auth/reenviar-codigo").send({ email });
    assert.equal(reenvio.status, 200);
    const codigo = ultimoCodigo(email);
    assert.match(codigo, /^\d{6}$/);

    const verif = await request(app).post("/api/auth/verificar-email").send({ email, code: codigo });
    assert.equal(verif.status, 200);
  });

  it("si falla un reenvío, se puede reintentar sin esperar los 60 s", async () => {
    const email = "fallo-reenvio@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "FalloReenvio" });
    await consultar("UPDATE users SET verificationTokenExpiresAt = DATE_SUB(verificationTokenExpiresAt, INTERVAL 2 MINUTE) WHERE email = ?", [email]);

    const fallido = await conEnvioFallido(() => request(app).post("/api/auth/reenviar-codigo").send({ email }));
    assert.equal(fallido.status, 200);

    const enviadosAntes = bandeja.length;
    const reintento = await request(app).post("/api/auth/reenviar-codigo").send({ email });
    assert.equal(reintento.status, 200);
    assert.equal(bandeja.length, enviadosAntes + 1);

    const verif = await request(app).post("/api/auth/verificar-email").send({ email, code: ultimoCodigo(email) });
    assert.equal(verif.status, 200);
  });

  it("registrarse otra vez con un email sin verificar avisa sin cambiar la contraseña", async () => {
    const email = "registro-doble@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "Doble" });
    const [antes] = await consultar("SELECT password_hash FROM users WHERE email = ?", [email]);

    const enviadosAntes = bandeja.length;
    const otra = await registrar({ email, password: "OtraClave123", nombre: "Intruso" });
    assert.equal(otra.status, 400);
    assert.equal(otra.body.code, "EMAIL_NO_VERIFICADO");
    assert.equal(bandeja.length, enviadosAntes);

    const [despues] = await consultar("SELECT password_hash, nombre FROM users WHERE email = ?", [email]);
    assert.equal(despues.password_hash, antes.password_hash);
    assert.equal(despues.nombre, "Doble");
  });
});

describe("Login", () => {
  it("misma respuesta para email inexistente y contraseña incorrecta", async () => {
    const usuario = await crearUsuario("tecnico");
    const a = await request(app).post("/api/auth/iniciar-sesion").send({ email: "nadie@pruebas.test", password: PASSWORD });
    const b = await request(app).post("/api/auth/iniciar-sesion").send({ email: usuario.email, password: "incorrecta123" });
    assert.equal(a.status, 400);
    assert.equal(b.status, 400);
    assert.equal(a.body.message, b.body.message);
  });

  it("no revela que falta verificar si la contraseña es incorrecta", async () => {
    const usuario = await crearUsuario("cliente", { verificado: false });
    const r = await request(app).post("/api/auth/iniciar-sesion").send({ email: usuario.email, password: "incorrecta123" });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, undefined);
  });

  it("rechaza tokens manipulados o firmados con otro secreto", async () => {
    const usuario = await crearUsuario("cliente");
    const falso = jwt.sign({ usuarioId: usuario.id }, "otro-secreto");
    const r = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${falso}`);
    assert.equal(r.status, 401);

    const sinFirma = jwt.sign({ usuarioId: usuario.id }, null, { algorithm: "none" });
    const r2 = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${sinFirma}`);
    assert.equal(r2.status, 401);
  });

  it("acepta el token por cookie", async () => {
    const usuario = await crearUsuario("cliente");
    const r = await request(app).get("/api/auth/perfil").set("Cookie", `token=${usuario.token}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.usuario.email, usuario.email);
  });
});

describe("Contraseña", () => {
  it("restablecer: token de un solo uso, hasheado en BD, invalida JWT anteriores", async () => {
    const usuario = await crearUsuario("tecnico");
    // El JWT viejo debe tener iat en un segundo anterior al cambio
    const tokenViejo = jwt.sign({ usuarioId: usuario.id, iat: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET);

    // Como lo envía un navegador: la ñ va codificada
    const r = await request(app).post("/api/auth/olvide-contrase%C3%B1a").send({ email: usuario.email });
    assert.equal(r.status, 200);
    const token = ultimoTokenReset(usuario.email);
    assert.match(token, /^[a-f0-9]{64}$/);
    const [fila] = await consultar("SELECT resetToken FROM users WHERE id = ?", [usuario.id]);
    assert.notEqual(fila.resetToken, token);

    const inexistente = await request(app).post("/api/auth/olvide-contraseña").send({ email: "nadie@pruebas.test" });
    assert.equal(inexistente.body.message, r.body.message);

    const ruta = `/api/auth/restablecer-contrase%C3%B1a/${token}`;
    assert.equal((await request(app).post(ruta).send({ password: "corta" })).status, 400);
    assert.equal((await request(app).post(ruta).send({ password: "NuevaClave123" })).status, 200);
    assert.equal((await request(app).post(ruta).send({ password: "OtraClave123" })).status, 400);

    const login = await request(app).post("/api/auth/iniciar-sesion").send({ email: usuario.email, password: "NuevaClave123" });
    assert.equal(login.status, 200);

    const perfil = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${tokenViejo}`);
    assert.equal(perfil.status, 401);
  });

  it("el link del email apunta a la ruta con hash del frontend", () => {
    const anterior = process.env.CLIENT_URL;
    try {
      process.env.CLIENT_URL = "https://infraexpert.cl/";
      assert.equal(urlRestablecimiento("abc123"), "https://infraexpert.cl/#/restablecer-contrasena/abc123");
    } finally {
      process.env.CLIENT_URL = anterior;
    }
  });

  it("restablecer la contraseña verifica una cuenta que nunca recibió el código", async () => {
    const email = "reset-sin-verificar@pruebas.test";
    await registrar({ email, password: "ClaveSegura1", nombre: "SinCodigo" });
    await request(app).post("/api/auth/olvide-contrase%C3%B1a").send({ email });
    const token = ultimoTokenReset(email);

    const r = await request(app).post(`/api/auth/restablecer-contrase%C3%B1a/${token}`).send({ password: "NuevaClave123" });
    assert.equal(r.status, 200);
    const login = await request(app).post("/api/auth/iniciar-sesion").send({ email, password: "NuevaClave123" });
    assert.equal(login.status, 200);
  });

  it("cambiar contraseña exige la actual y entrega un token nuevo válido", async () => {
    const usuario = await crearUsuario("cliente");
    const mal = await request(app).post("/api/auth/cambiar-password")
      .set("Authorization", `Bearer ${usuario.token}`)
      .send({ contraseñaActual: "incorrecta123", nuevaContraseña: "NuevaClave123" });
    assert.equal(mal.status, 400);

    const ok = await request(app).post("/api/auth/cambiar-password")
      .set("Authorization", `Bearer ${usuario.token}`)
      .send({ contraseñaActual: PASSWORD, nuevaContraseña: "NuevaClave123" });
    assert.equal(ok.status, 200);
    const perfil = await request(app).get("/api/auth/perfil").set("Authorization", `Bearer ${ok.body.token}`);
    assert.equal(perfil.status, 200);
  });
});

describe("Roles de usuario", () => {
  it("solo el superadmin cambia roles; el admin solo ve técnicos y clientes", async () => {
    const superadmin = await crearUsuario("superadmin");
    const admin = await crearUsuario("admin");
    const cliente = await crearUsuario("cliente");

    const porAdmin = await request(app).put(`/api/auth/usuarios/${cliente.id}/rol`)
      .set("Authorization", `Bearer ${admin.token}`).send({ nuevoRol: "admin" });
    assert.equal(porAdmin.status, 403);

    const invalido = await request(app).put(`/api/auth/usuarios/${cliente.id}/rol`)
      .set("Authorization", `Bearer ${superadmin.token}`).send({ nuevoRol: "superadmin" });
    assert.equal(invalido.status, 400);

    const ok = await request(app).put(`/api/auth/usuarios/${cliente.id}/rol`)
      .set("Authorization", `Bearer ${superadmin.token}`).send({ nuevoRol: "tecnico" });
    assert.equal(ok.status, 200);

    const lista = await request(app).get("/api/auth/usuarios").set("Authorization", `Bearer ${admin.token}`);
    assert.equal(lista.status, 200);
    assert.ok(lista.body.usuarios.length > 0);
    assert.ok(lista.body.usuarios.every((u) => ["tecnico", "cliente"].includes(u.rol)));

    const pideAdmins = await request(app).get("/api/auth/usuarios?rol=admin").set("Authorization", `Bearer ${admin.token}`);
    assert.equal(pideAdmins.status, 403);

    // Ahora es técnico: tampoco puede listar usuarios
    const porTecnico = await request(app).get("/api/auth/usuarios").set("Authorization", `Bearer ${cliente.token}`);
    assert.equal(porTecnico.status, 403);
  });

  it("actualizar perfil no permite cambiar el rol", async () => {
    const cliente = await crearUsuario("cliente");
    const r = await request(app).put("/api/auth/perfil").set("Authorization", `Bearer ${cliente.token}`)
      .send({ nombre: "Otro", email: cliente.email, rol: "superadmin" });
    assert.equal(r.status, 200);
    const [fila] = await consultar("SELECT rol FROM users WHERE id = ?", [cliente.id]);
    assert.equal(fila.rol, "cliente");
  });
});
