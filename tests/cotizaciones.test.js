// Cotizaciones online: creación, totales con IVA, envío, link público, aprobación y accesos
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import app from "../app.js";
import { bandeja, ultimoTokenCotizacion } from "./helpers/correo.js";
import { prepararBD, cerrarBD, crearUsuario, crearPlanta, asignarPlanta, consultar } from "./helpers/bd.js";
import { como, lista, descargar, esPDF } from "./helpers/peticiones.js";
import { esperarNotificaciones } from "../services/notificaciones.js";
import { calcularTotales } from "../models/cotizacionModel.js";

let A, B, superadmin, adminA, adminB, tecnicoA, clienteA, clienteB;

const ITEMS = [
  { descripcion: "Bomba sumergible 1 HP", cantidad: 1, unidad: "un", precio_unitario: 250000 },
  { descripcion: "Mano de obra", cantidad: 3.5, unidad: "hr", precio_unitario: 18000 }
];
// neto = 250000 + 63000 = 313000; IVA 19% = 59470; total = 372470

const cuerpo = (extra = {}) => ({
  plantId: A,
  titulo: "Cambio de bomba",
  descripcion: "Reemplazo de bomba dañada",
  items: ITEMS,
  ...extra
});

const crear = async (extra = {}, usuario = adminA) => {
  const r = await como(usuario).post("/api/cotizaciones", cuerpo(extra));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.cotizacion;
};

const crearYEnviar = async (extra = {}) => {
  const c = await crear(extra);
  const r = await como(adminA).post(`/api/cotizaciones/${c.id}/enviar`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cotizacion: r.body.cotizacion, token: ultimoTokenCotizacion(r.body.cotizacion.clienteEmail) };
};

const publica = () => request(app);

before(async () => {
  await prepararBD();
  A = await crearPlanta("Edificio A");
  B = await crearPlanta("Casa B");
  superadmin = await crearUsuario("superadmin");
  adminA = await crearUsuario("admin");
  adminB = await crearUsuario("admin");
  tecnicoA = await crearUsuario("tecnico");
  clienteA = await crearUsuario("cliente");
  clienteB = await crearUsuario("cliente");
  for (const u of [adminA, tecnicoA, clienteA]) await asignarPlanta(u.id, A);
  for (const u of [adminB, clienteB]) await asignarPlanta(u.id, B);
});
after(cerrarBD);

describe("Totales", () => {
  it("calcula neto, IVA 19% redondeado y total en pesos enteros", () => {
    const t = calcularTotales(ITEMS);
    assert.equal(t.neto, 313000);
    assert.equal(t.iva, 59470);
    assert.equal(t.total, 372470);
    assert.equal(t.items[1].subtotal, 63000);
  });
});

describe("Crear cotización", () => {
  it("el admin crea un borrador con número correlativo y totales del servidor", async () => {
    const c1 = await crear({ clienteId: clienteA.id, neto: 1, total: 1 });
    const c2 = await crear({ clienteNombre: "Juan Pérez", clienteEmail: "JUAN@casa.test" });
    const anio = new Date().getFullYear();
    assert.match(c1.numero, new RegExp(`^COT-${anio}-\\d{4}$`));
    assert.equal(Number(c2.numero.slice(-4)), Number(c1.numero.slice(-4)) + 1);
    assert.equal(c1.estado, "borrador");
    assert.equal(c1.neto, 313000);
    assert.equal(c1.iva, 59470);
    assert.equal(c1.total, 372470);
    assert.equal(c1.tasaIva, 19);
    assert.equal(c1.validezDias, 15);
    assert.equal(c1.items.length, 2);
    assert.equal(c1.clienteEmail, clienteA.email);
    assert.equal(c2.clienteId, null);
    assert.equal(c2.clienteEmail, "juan@casa.test");
  });

  it("valida ítems, cliente, destino y validez", async () => {
    const casos = [
      { items: [] },
      { items: [{ descripcion: "x", cantidad: 0, unidad: "un", precio_unitario: 1 }] },
      { items: [{ descripcion: "x", cantidad: 1, unidad: "un", precio_unitario: 10.5 }] },
      { items: [{ descripcion: "x", cantidad: 1, unidad: "", precio_unitario: 1 }] },
      { clienteNombre: "Sin email" },
      { clienteNombre: "Mal", clienteEmail: "no-es-email" },
      { clienteId: clienteB.id }, // cliente de otra planta
      { clienteId: tecnicoA.id }, // no es cliente
      { clienteId: clienteA.id, destino: "otra" },
      { clienteId: clienteA.id, validezDias: 0 },
      { clienteId: clienteA.id, titulo: "" }
    ];
    for (const extra of casos) {
      const r = await como(adminA).post("/api/cotizaciones", cuerpo(extra));
      assert.equal(r.status, 400, `${JSON.stringify(extra)} → ${r.status} ${JSON.stringify(r.body)}`);
    }
  });

  it("solo admin/superadmin crean, y el admin solo en sus plantas", async () => {
    const base = cuerpo({ clienteNombre: "X", clienteEmail: "x@x.test" });
    assert.equal((await como(tecnicoA).post("/api/cotizaciones", base)).status, 403);
    assert.equal((await como(clienteA).post("/api/cotizaciones", base)).status, 403);
    assert.equal((await como(adminB).post("/api/cotizaciones", base)).status, 403);
    assert.equal((await como(superadmin).post("/api/cotizaciones", base)).status, 201);
  });
});

describe("Editar y enviar", () => {
  it("edita el borrador y recalcula; después de enviada ya no se edita", async () => {
    const c = await crear({ clienteId: clienteA.id });
    const r = await como(adminA).put(`/api/cotizaciones/${c.id}`, {
      titulo: "Nuevo título",
      items: [{ descripcion: "Visita técnica", cantidad: 1, unidad: "un", precio_unitario: 10000 }]
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.cotizacion.titulo, "Nuevo título");
    assert.equal(r.body.cotizacion.total, 11900);
    assert.equal(r.body.cotizacion.items.length, 1);

    const envio = await como(adminA).post(`/api/cotizaciones/${c.id}/enviar`);
    assert.equal(envio.status, 200);
    assert.equal(envio.body.cotizacion.estado, "enviada");
    assert.ok(envio.body.cotizacion.fechaVencimiento);
    assert.equal(envio.body.emailEnviado, true);

    const editar = await como(adminA).put(`/api/cotizaciones/${c.id}`, { titulo: "otro" });
    assert.equal(editar.status, 400);
  });

  it("el correo lleva un token que no queda en claro en la BD; reenviar invalida el anterior", async () => {
    const { cotizacion, token } = await crearYEnviar({ clienteNombre: "Ana", clienteEmail: "ana@casa.test" });
    assert.match(token, /^[a-f0-9]{64}$/);
    const [fila] = await consultar("SELECT tokenHash FROM cotizaciones WHERE id = ?", [cotizacion.id]);
    assert.notEqual(fila.tokenHash, token);
    assert.equal((await publica().get(`/api/cotizaciones/publica/${token}`)).status, 200);

    await como(adminA).post(`/api/cotizaciones/${cotizacion.id}/enviar`);
    const nuevo = ultimoTokenCotizacion("ana@casa.test");
    assert.notEqual(nuevo, token);
    assert.equal((await publica().get(`/api/cotizaciones/publica/${token}`)).status, 404);
    assert.equal((await publica().get(`/api/cotizaciones/publica/${nuevo}`)).status, 200);
  });
});

describe("Link público", () => {
  it("muestra la cotización sin datos internos y descarga el PDF", async () => {
    const { token } = await crearYEnviar({ clienteNombre: "Pedro", clienteEmail: "pedro@casa.test" });
    const r = await publica().get(`/api/cotizaciones/publica/${token}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.cotizacion.total, 372470);
    assert.equal(r.body.cotizacion.items.length, 2);
    assert.equal(r.body.cotizacion.creadoPor, undefined);
    assert.equal(r.body.cotizacion.tokenHash, undefined);

    const pdf = await request(app).get(`/api/cotizaciones/publica/${token}/pdf`)
      .buffer(true).parse((res, cb) => { const p = []; res.on("data", (c) => p.push(c)); res.on("end", () => cb(null, Buffer.concat(p))); });
    esPDF(pdf);
  });

  it("token inválido → 404", async () => {
    assert.equal((await publica().get("/api/cotizaciones/publica/abc")).status, 404);
    assert.equal((await publica().get(`/api/cotizaciones/publica/${"a".repeat(64)}`)).status, 404);
  });

  it("aprobar crea la incidencia pendiente con los ítems como materiales y avisa al equipo", async () => {
    const { cotizacion, token } = await crearYEnviar({ clienteNombre: "Rosa", clienteEmail: "rosa@casa.test" });
    bandeja.length = 0;
    const r = await publica().post(`/api/cotizaciones/publica/${token}/aprobar`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.cotizacion.estado, "aprobada");
    const incidenciaId = r.body.cotizacion.incidenciaId;
    assert.ok(incidenciaId);

    const [inc] = await consultar("SELECT * FROM incidencias WHERE id = ?", [incidenciaId]);
    assert.equal(inc.estado, "pendiente");
    assert.equal(inc.plantId, A);
    assert.equal(inc.userId, adminA.id); // sin cuenta de cliente: queda a nombre del creador
    const mats = await consultar("SELECT * FROM incidencia_materiales WHERE incidencia_id = ?", [incidenciaId]);
    assert.equal(mats.length, 2);
    assert.equal(Number(mats[0].costo), 250000);

    const [c] = await consultar("SELECT respuestaVia, respondidoPor FROM cotizaciones WHERE id = ?", [cotizacion.id]);
    assert.equal(c.respuestaVia, "link");
    assert.equal(c.respondidoPor, null);

    await esperarNotificaciones();
    const para = bandeja.filter((m) => m.metodo === "sendEmail").map((m) => m.args[0]);
    assert.deepEqual(para, [adminA.email]); // creador = admin de la planta, sin duplicar

    // Una sola respuesta
    const otra = await publica().post(`/api/cotizaciones/publica/${token}/rechazar`);
    assert.equal(otra.status, 409);
    assert.equal(otra.body.estado, "aprobada");
  });

  it("aprobar con destino mantenimiento crea un mantenimiento pendiente", async () => {
    const { token } = await crearYEnviar({
      clienteNombre: "Luis", clienteEmail: "luis@casa.test", destino: "mantenimiento", tipoMantenimiento: "preventivo"
    });
    const r = await publica().post(`/api/cotizaciones/publica/${token}/aprobar`);
    assert.equal(r.status, 200);
    const [m] = await consultar("SELECT * FROM mantenimientos WHERE id = ?", [r.body.cotizacion.mantenimientoId]);
    assert.equal(m.estado, "pendiente");
    assert.equal(m.tipo, "preventivo");
    const mats = await consultar("SELECT * FROM mantenimiento_materiales WHERE mantenimiento_id = ?", [m.id]);
    assert.equal(mats.length, 2);
  });

  it("rechazar guarda el motivo y no crea trabajo", async () => {
    const { token } = await crearYEnviar({ clienteNombre: "Eva", clienteEmail: "eva@casa.test" });
    const r = await publica().post(`/api/cotizaciones/publica/${token}/rechazar`).send({ motivo: "Muy caro" });
    assert.equal(r.status, 200);
    assert.equal(r.body.cotizacion.estado, "rechazada");
    assert.equal(r.body.cotizacion.motivoRechazo, "Muy caro");
    assert.equal(r.body.cotizacion.incidenciaId, null);
  });

  it("vencida: no se puede aprobar y reenviarla renueva la validez", async () => {
    const { cotizacion, token } = await crearYEnviar({ clienteNombre: "Tito", clienteEmail: "tito@casa.test" });
    await consultar("UPDATE cotizaciones SET fechaVencimiento = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE id = ?", [cotizacion.id]);
    const r = await publica().post(`/api/cotizaciones/publica/${token}/aprobar`);
    assert.equal(r.status, 409);
    assert.equal(r.body.estado, "vencida");

    const reenvio = await como(adminA).post(`/api/cotizaciones/${cotizacion.id}/enviar`);
    assert.equal(reenvio.status, 200);
    assert.equal(reenvio.body.cotizacion.estado, "enviada");
    const ok = await publica().post(`/api/cotizaciones/publica/${ultimoTokenCotizacion("tito@casa.test")}/aprobar`);
    assert.equal(ok.status, 200);
  });
});

describe("Cliente en la app", () => {
  it("ve solo sus cotizaciones enviadas y aprueba desde la app; la incidencia queda a su nombre", async () => {
    const borrador = await crear({ clienteId: clienteA.id });
    const { cotizacion } = await crearYEnviar({ clienteId: clienteA.id });

    const r = await como(clienteA).get("/api/cotizaciones");
    assert.equal(r.status, 200);
    const ids = lista(r.body).map((c) => c.id);
    assert.ok(ids.includes(cotizacion.id));
    assert.ok(!ids.includes(borrador.id));
    assert.ok(lista(r.body).every((c) => c.estado !== "borrador"));

    assert.equal((await como(clienteA).get(`/api/cotizaciones/${borrador.id}`)).status, 404);
    assert.equal((await como(clienteB).get(`/api/cotizaciones/${cotizacion.id}`)).status, 404);
    esPDF(await descargar(clienteA, `/api/cotizaciones/${cotizacion.id}/pdf`));

    const aprobar = await como(clienteA).post(`/api/cotizaciones/${cotizacion.id}/aprobar`);
    assert.equal(aprobar.status, 200, JSON.stringify(aprobar.body));
    const [inc] = await consultar("SELECT userId FROM incidencias WHERE id = ?", [aprobar.body.cotizacion.incidenciaId]);
    assert.equal(inc.userId, clienteA.id);

    // Y la ve en sus incidencias
    const incs = lista((await como(clienteA).get("/api/incidencias")).body).map((i) => i.id);
    assert.ok(incs.includes(aprobar.body.cotizacion.incidenciaId));
  });

  it("el cliente no puede editar, enviar ni borrar", async () => {
    const { cotizacion } = await crearYEnviar({ clienteId: clienteA.id });
    assert.equal((await como(clienteA).put(`/api/cotizaciones/${cotizacion.id}`, { titulo: "x" })).status, 403);
    assert.equal((await como(clienteA).post(`/api/cotizaciones/${cotizacion.id}/enviar`)).status, 403);
    assert.equal((await como(clienteA).delete(`/api/cotizaciones/${cotizacion.id}`)).status, 403);
  });
});

describe("Accesos del equipo", () => {
  it("el técnico ve las enviadas de sus plantas en solo lectura, sin borradores", async () => {
    const borrador = await crear({ clienteId: clienteA.id });
    const { cotizacion: enviada } = await crearYEnviar({ clienteId: clienteA.id });

    const r = await como(tecnicoA).get("/api/cotizaciones");
    assert.equal(r.status, 200);
    const ids = lista(r.body).map((x) => x.id);
    assert.ok(ids.includes(enviada.id));
    assert.ok(!ids.includes(borrador.id));
    assert.ok(lista(r.body).every((c) => c.estado !== "borrador" && c.plantId === A));
    assert.equal(lista((await como(tecnicoA).get("/api/cotizaciones?estado=borrador")).body).length, 0);

    assert.equal((await como(tecnicoA).get(`/api/cotizaciones/${enviada.id}`)).status, 200);
    assert.equal((await como(tecnicoA).get(`/api/cotizaciones/${borrador.id}`)).status, 404);
    assert.equal((await como(tecnicoA).get(`/api/cotizaciones/${enviada.id}/pdf`)).status, 200);

    // Solo lectura: no crea, edita, envía, responde ni borra
    assert.equal((await como(tecnicoA).post(`/api/cotizaciones/${enviada.id}/aprobar`)).status, 403);
    assert.equal((await como(tecnicoA).post(`/api/cotizaciones/${enviada.id}/rechazar`, {})).status, 403);
    assert.equal((await como(tecnicoA).put(`/api/cotizaciones/${borrador.id}`, { titulo: "x" })).status, 403);
    assert.equal((await como(tecnicoA).post(`/api/cotizaciones/${borrador.id}/enviar`)).status, 403);
    assert.equal((await como(tecnicoA).delete(`/api/cotizaciones/${enviada.id}`)).status, 403);
  });

  it("el técnico no ve las de plantas ajenas; el admin de otra planta tampoco", async () => {
    const tecnicoB = await crearUsuario("tecnico");
    await asignarPlanta(tecnicoB.id, B);
    const { cotizacion: c } = await crearYEnviar({ clienteId: clienteA.id });
    assert.equal((await como(tecnicoB).get(`/api/cotizaciones/${c.id}`)).status, 403);
    assert.ok(!lista((await como(tecnicoB).get("/api/cotizaciones")).body).some((x) => x.id === c.id));
    assert.equal((await como(adminB).get(`/api/cotizaciones/${c.id}`)).status, 403);
    const idsB = lista((await como(adminB).get("/api/cotizaciones")).body).map((x) => x.id);
    assert.ok(!idsB.includes(c.id));
    assert.equal((await como(superadmin).get(`/api/cotizaciones/${c.id}`)).status, 200);
  });

  it("filtra por estado y valida el filtro", async () => {
    const r = await como(adminA).get("/api/cotizaciones?estado=aprobada");
    assert.equal(r.status, 200);
    assert.ok(lista(r.body).length > 0);
    assert.ok(lista(r.body).every((c) => c.estado === "aprobada"));
    assert.equal((await como(adminA).get("/api/cotizaciones?estado=otro")).status, 400);
  });

  it("se puede borrar una no aprobada, pero no una aprobada", async () => {
    const c = await crear({ clienteId: clienteA.id });
    assert.equal((await como(adminA).delete(`/api/cotizaciones/${c.id}`)).status, 200);
    assert.equal((await como(adminA).get(`/api/cotizaciones/${c.id}`)).status, 404);

    const [aprobada] = await consultar("SELECT id FROM cotizaciones WHERE estado = 'aprobada' AND plantId = ? LIMIT 1", [A]);
    assert.equal((await como(adminA).delete(`/api/cotizaciones/${aprobada.id}`)).status, 400);
  });
});

describe("Solicitudes de cotización del cliente", () => {
  const pedir = (usuario, extra = {}) => como(usuario).post("/api/cotizaciones/solicitudes", {
    plantId: A, titulo: "Revisar bomba", descripcion: "La bomba hace ruido al partir", ...extra
  });

  it("el cliente pide una cotización y avisa por correo a los admin de la planta", async () => {
    await esperarNotificaciones();
    bandeja.length = 0;
    const r = await pedir(clienteA);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.solicitud.estado, "pendiente");
    assert.equal(r.body.solicitud.clienteId, clienteA.id);
    await esperarNotificaciones();
    const para = bandeja.filter((m) => m.metodo === "sendEmail").map((m) => m.args[0]);
    assert.deepEqual(para, [adminA.email]);
  });

  it("valida datos, planta y rol", async () => {
    assert.equal((await pedir(clienteA, { titulo: "" })).status, 400);
    assert.equal((await pedir(clienteA, { descripcion: " " })).status, 400);
    assert.equal((await pedir(clienteA, { plantId: "x" })).status, 400);
    assert.equal((await pedir(clienteA, { plantId: B })).status, 403);
    assert.equal((await pedir(adminA)).status, 403);
    assert.equal((await pedir(tecnicoA)).status, 403);
  });

  it("cada uno ve solo lo que le toca", async () => {
    await pedir(clienteB, { plantId: B });
    const delCliente = lista((await como(clienteA).get("/api/cotizaciones/solicitudes")).body);
    assert.ok(delCliente.length > 0 && delCliente.every((s) => s.clienteId === clienteA.id));
    const delAdminA = lista((await como(adminA).get("/api/cotizaciones/solicitudes")).body);
    assert.ok(delAdminA.length > 0 && delAdminA.every((s) => s.plantId === A));
    assert.equal((await como(tecnicoA).get("/api/cotizaciones/solicitudes")).status, 403);
  });

  it("el admin la convierte en cotización: queda cotizada y enlazada; no se puede usar dos veces", async () => {
    const { body } = await pedir(clienteA, { titulo: "Cambio de flotador" });
    const solicitud = body.solicitud;

    // Otra planta → 400; admin de otra planta → 403
    assert.equal((await como(adminA).post("/api/cotizaciones", cuerpo({ plantId: B, clienteId: clienteB.id, solicitudId: solicitud.id }))).status, 403);
    assert.equal((await como(adminB).post("/api/cotizaciones", { ...cuerpo({ plantId: B, clienteId: clienteB.id }), solicitudId: solicitud.id })).status, 403);

    const c = await crear({ clienteId: clienteA.id, solicitudId: solicitud.id });
    const [fila] = await consultar("SELECT estado, cotizacionId, atendidaPor FROM solicitudes_cotizacion WHERE id = ?", [solicitud.id]);
    assert.equal(fila.estado, "cotizada");
    assert.equal(fila.cotizacionId, c.id);
    assert.equal(fila.atendidaPor, adminA.id);

    const otra = await como(adminA).post("/api/cotizaciones", cuerpo({ clienteId: clienteA.id, solicitudId: solicitud.id }));
    assert.equal(otra.status, 409);

    const vista = lista((await como(clienteA).get("/api/cotizaciones/solicitudes")).body).find((s) => s.id === solicitud.id);
    assert.equal(vista.cotizacionNumero, c.numero);
  });

  it("el admin puede descartarla con motivo, solo una vez y solo en sus plantas", async () => {
    const { body } = await pedir(clienteA, { titulo: "Pintar sala" });
    assert.equal((await como(adminB).post(`/api/cotizaciones/solicitudes/${body.solicitud.id}/descartar`)).status, 403);
    assert.equal((await como(clienteA).post(`/api/cotizaciones/solicitudes/${body.solicitud.id}/descartar`)).status, 403);
    const r = await como(adminA).post(`/api/cotizaciones/solicitudes/${body.solicitud.id}/descartar`, { motivo: "No hacemos pintura" });
    assert.equal(r.status, 200);
    assert.equal(r.body.solicitud.estado, "descartada");
    assert.equal(r.body.solicitud.motivoDescarte, "No hacemos pintura");
    assert.equal((await como(adminA).post(`/api/cotizaciones/solicitudes/${body.solicitud.id}/descartar`)).status, 409);
    assert.equal((await como(adminA).post("/api/cotizaciones/solicitudes/999999/descartar")).status, 404);
  });

  it("limita las solicitudes pendientes por cliente", async () => {
    const clienteC = await crearUsuario("cliente");
    await asignarPlanta(clienteC.id, A);
    for (let i = 0; i < 10; i++) assert.equal((await pedir(clienteC)).status, 201);
    assert.equal((await pedir(clienteC)).status, 429);
  });
});
