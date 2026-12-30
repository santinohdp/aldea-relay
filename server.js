// Relay de salas para Aldea Maldita.
// Dos jugadores se unen con un código y el servidor reenvía los mensajes binarios
// entre ellos. Ninguno de los dos necesita abrir puertos en su router.
const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sin 0/O/1/I para no confundir
const MAX_SALAS = 500;
const MAX_MENSAJE = 1024 * 1024; // 1 MB

// codigo -> { codigo, host, guest }
const salas = new Map();

function codigoNuevo() {
  let codigo;
  do {
    codigo = "";
    for (let i = 0; i < 6; i++) {
      codigo += ALFABETO[Math.floor(Math.random() * ALFABETO.length)];
    }
  } while (salas.has(codigo));
  return codigo;
}

function enviarJson(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function otroDe(ws) {
  const sala = ws.sala;
  if (!sala) return null;
  return ws.rol === 1 ? sala.guest : sala.host;
}

const servidorHttp = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("aldea-relay ok\n");
});

const wss = new WebSocketServer({ server: servidorHttp, maxPayload: MAX_MENSAJE });

wss.on("connection", (ws) => {
  ws.sala = null;
  ws.rol = null;

  ws.on("message", (dato, esBinario) => {
    // Mensajes binarios del juego: se reenvían tal cual al otro jugador.
    if (esBinario) {
      const otro = otroDe(ws);
      if (otro && otro.readyState === 1) otro.send(dato, { binary: true });
      return;
    }

    // Mensajes de control en JSON.
    let msg;
    try {
      msg = JSON.parse(dato.toString());
    } catch {
      return;
    }
    if (ws.sala || !msg || typeof msg.t !== "string") return;

    if (msg.t === "crear") {
      if (salas.size >= MAX_SALAS) {
        enviarJson(ws, { t: "error", msg: "El servidor está lleno. Probá más tarde." });
        return;
      }
      const codigo = codigoNuevo();
      const sala = { codigo, host: ws, guest: null };
      salas.set(codigo, sala);
      console.log(new Date().toISOString(), "sala creada", codigo, "salas activas:", salas.size);
      ws.sala = sala;
      ws.rol = 1;
      enviarJson(ws, { t: "sala", codigo, id: 1 });
      return;
    }

    if (msg.t === "unir") {
      const codigo = String(msg.codigo || "").trim().toUpperCase();
      const sala = salas.get(codigo);
      if (!sala || !sala.host || sala.host.readyState !== 1) {
        console.log(new Date().toISOString(), "intento de unirse a sala inexistente", codigo);
        enviarJson(ws, { t: "error", msg: "No existe una sala con ese código." });
        return;
      }
      if (sala.guest) {
        enviarJson(ws, { t: "error", msg: "La sala ya está completa." });
        return;
      }
      sala.guest = ws;
      console.log(new Date().toISOString(), "invitado unido a", codigo);
      ws.sala = sala;
      ws.rol = 2;
      enviarJson(ws, { t: "ok", id: 2 });
      enviarJson(sala.host, { t: "llego", id: 2 });
      return;
    }
  });

  ws.on("close", (_codigoCierre) => {
    const sala = ws.sala;
    if (!sala) return;
    const otro = otroDe(ws);
    enviarJson(otro, { t: "salio" });
    // Si se va cualquiera de los dos, la sala termina.
    console.log(new Date().toISOString(), "conexion cerrada en sala", sala.codigo, "rol", ws.rol, "codigo", _codigoCierre);
    salas.delete(sala.codigo);
    ws.sala = null;
  });
});

// Ping cada 25 s solo para mantener viva la conexión frente a Render.
// NO se cierra a nadie por no responder: la sala termina únicamente cuando la conexión se cierra de verdad.
const latido = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState === 1) ws.ping();
  }
}, 25000);

wss.on("close", () => clearInterval(latido));

servidorHttp.listen(PORT, "0.0.0.0", () => {
  console.log(`aldea-relay escuchando en el puerto ${PORT}`);
});
