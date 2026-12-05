import crypto from "crypto";

// Parámetros del código de verificación de email (OTP)
export const OTP_MINUTOS_EXPIRACION = 15;
export const OTP_MAX_INTENTOS = 5;
export const OTP_SEGUNDOS_ENTRE_REENVIOS = 60;

// Código de 6 dígitos con aleatoriedad criptográfica (nunca Math.random)
export const generarCodigoOTP = () => crypto.randomInt(100000, 1000000).toString();

// Token largo para el link de restablecimiento de contraseña
export const generarTokenRestablecimiento = () => crypto.randomBytes(32).toString("hex");

// Los códigos y tokens se guardan hasheados (SHA-256, hex de 64 chars), nunca en texto plano
export const hashearToken = (valor) =>
  crypto.createHash("sha256").update(String(valor)).digest("hex");

// Compara un valor en claro con un hash guardado en tiempo constante
export const coincideConHash = (valor, hashGuardado) => {
  if (!valor || !hashGuardado) return false;
  const a = Buffer.from(hashearToken(valor), "hex");
  const b = Buffer.from(String(hashGuardado), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
