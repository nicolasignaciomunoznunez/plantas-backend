// Intercepta los envíos de EmailService: guarda los correos en memoria
// para que las pruebas lean, por ejemplo, el código OTP enviado.
// Los push también se interceptan (ninguna prueba llama a Expo)
import "./push.js";
import EmailService from "../../services/BrevoService.js";

export const bandeja = [];

const metodos = [
  "sendEmail",
  "sendVerificationEmail",
  "sendWelcomeEmail",
  "sendPasswordResetEmail",
  "sendPasswordResetConfirmation",
  "sendContactFormEmail",
  "sendContactConfirmationEmail",
  "sendCotizacionEmail"
];

for (const metodo of metodos) {
  EmailService[metodo] = async (...args) => {
    bandeja.push({ metodo, args });
    return { success: true, messageId: `prueba-${bandeja.length}` };
  };
}
EmailService.testConnection = async () => true;

// Último código OTP enviado a ese email
export const ultimoCodigo = (email) => {
  const correo = [...bandeja].reverse().find(
    (c) => c.metodo === "sendVerificationEmail" && c.args[0] === email
  );
  return correo?.args[1];
};

// Último token de restablecimiento enviado a ese email
export const ultimoTokenReset = (email) => {
  const correo = [...bandeja].reverse().find(
    (c) => c.metodo === "sendPasswordResetEmail" && c.args[0] === email
  );
  return correo?.args[1];
};

// Último token del link de cotización enviado a ese email
export const ultimoTokenCotizacion = (email) => {
  const correo = [...bandeja].reverse().find(
    (c) => c.metodo === "sendCotizacionEmail" && c.args[0] === email
  );
  return correo?.args[3];
};
