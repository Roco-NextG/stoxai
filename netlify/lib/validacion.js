// Validaciones de cuentas (JS puro).

export const ROLES_ASIGNABLES = ["guest", "user"]; // nunca "admin"
export const RESERVADOS = ["admin", "kiosko"];

const RE_USUARIO = /^[a-z0-9._-]{3,32}$/;

export function normalizarUsuario(u) {
  return typeof u === "string" ? u.trim().toLowerCase() : "";
}

// Devuelve null si es valido, o el mensaje de error.
export function errorUsuario(u) {
  if (typeof u !== "string" || !RE_USUARIO.test(u)) {
    return "el usuario debe tener 3-32 caracteres: letras, numeros, guion, punto o guion bajo";
  }
  return null;
}

export function errorPassword(p) {
  if (typeof p !== "string" || p.length < 10) return "la contraseña debe tener al menos 10 caracteres";
  if (p.length > 200) return "la contraseña es demasiado larga";
  return null;
}

export function errorRolAsignable(r) {
  return ROLES_ASIGNABLES.includes(r) ? null : "rol no valido (guest o user)";
}

export function esReservado(u, nombreAdmin = "admin") {
  return RESERVADOS.includes(u) || u === nombreAdmin;
}

// "admin:contraseña" -> { usuario, password } (la contraseña puede contener ":")
export function parsearCredencialesAdmin(texto) {
  const t = typeof texto === "string" ? texto.trim() : "";
  const i = t.indexOf(":");
  if (i <= 0 || i === t.length - 1) return null;
  return { usuario: t.slice(0, i).trim().toLowerCase(), password: t.slice(i + 1) };
}