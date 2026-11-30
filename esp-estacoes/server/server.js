
const WebSocket = require("ws");
const readline = require("readline");
const http = require("http");
const fs = require("fs");
const path = require("path");

// =====================================================
// CONFIGURAÇÕES
// =====================================================

const PORT = 3000;
const HTTP_PORT = 8080;

const publicPath = path.join(__dirname, "../public");

const httpServer = http.createServer((req, res) => {
    const filePath = path.join(publicPath, "index.html");

    fs.readFile(filePath, (error, content) => {
        if (error) {
            res.writeHead(500);
            res.end("Erro ao carregar o painel.");
            return;
        }

        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8"
        });

        res.end(content);
    });
});

httpServer.listen(HTTP_PORT, "0.0.0.0", () => {
    console.log(`[OK] Painel web: http://localhost:${HTTP_PORT}`);
});

const server = new WebSocket.Server({
    host: "0.0.0.0",
    port: PORT,
});

// =====================================================
// CONEXÕES
// =====================================================

let esp32AGV = null;
let esp32LEDs = null;

const paineis = new Set();

// =====================================================
// ESTADO DO SISTEMA
// =====================================================

let rotaAtual = [];
let ultimaEstacao = null;
let paradasRealizadas = 0;

let trajetoFinalizado = false;

const logs = [];

function obterEstado() {
    return {
        agvConectado:
            !!esp32AGV &&
            esp32AGV.readyState === WebSocket.OPEN,

        ledsConectados:
            !!esp32LEDs &&
            esp32LEDs.readyState === WebSocket.OPEN,

        rota: rotaAtual,
        estacaoAtual: ultimaEstacao,
        paradasRealizadas,
        trajetoFinalizado
    };
}

// =====================================================
// COMUNICAÇÃO COM O PAINEL
// =====================================================

function enviarPainel(tipo, dados = {}) {
    const mensagem = JSON.stringify({
        tipo,
        ...dados
    });

    paineis.forEach((painel) => {
        if (painel.readyState === WebSocket.OPEN) {
            painel.send(mensagem);
        }
    });
}

function atualizarPainel() {
    enviarPainel("ESTADO", {
        estado: obterEstado()
    });
}

function registrarLog(tipo, mensagem) {
    const log = {
        tipo,
        mensagem,
        horario: new Date().toLocaleTimeString("pt-BR")
    };

    logs.push(log);

    if (logs.length > 100) {
        logs.shift();
    }

    enviarPainel("LOG", { log });

    console.log(`[${tipo}] ${mensagem}`);
}

// =====================================================
// INICIALIZAÇÃO
// =====================================================

console.log("================================");
console.log("SERVIDOR AGV");
console.log("================================");

server.on("listening", () => {
    console.log(`[OK] WebSocket iniciado na porta ${PORT}`);
    console.log("[AGUARDANDO] Conexoes dos dispositivos...");
});

server.on("error", (error) => {
    console.log("[ERRO] Servidor:", error.message);
});

// =====================================================
// ENVIO DA ROTA PARA O AGV
// =====================================================

function enviarRota() {
    if (!esp32AGV || esp32AGV.readyState !== WebSocket.OPEN) {
        registrarLog("AVISO", "AGV nao conectado. Rota armazenada.");
        return;
    }

    if (rotaAtual.length === 0) {
        registrarLog("ERRO", "Nenhuma rota definida.");
        return;
    }

    const mensagem = `ROTA:${rotaAtual.join(",")}`;

    esp32AGV.send(mensagem);

    registrarLog("ENVIO AGV", mensagem);
}

// =====================================================
// ENVIO DA ESTAÇÃO PARA OS LEDs
// =====================================================

function enviarEstacaoParaLEDs(estacao) {
    const mensagem = `ESTACAO:${estacao}`;

    ultimaEstacao = estacao;

    if (!esp32LEDs || esp32LEDs.readyState !== WebSocket.OPEN) {
        registrarLog("AVISO", "ESP8266 dos LEDs não conectado.");
        atualizarPainel();
        return;
    }

    esp32LEDs.send(mensagem);

    registrarLog("ENVIO LEDs", mensagem);

    atualizarPainel();
}

// =====================================================
// DEFINIÇÃO DA ROTA
// =====================================================

function definirRota(estacoes) {
    const valida =
        Array.isArray(estacoes) &&
        estacoes.length > 0 &&
        estacoes.length <= 3 &&
        estacoes.every((estacao, index) => {
            return (
                Number.isInteger(estacao) &&
                estacao >= 1 &&
                estacao <= 3 &&
                (index === 0 ||
                    estacao > estacoes[index - 1])
            );
        });

    if (!valida) {
        registrarLog("ERRO", "Rota invalida. Utilize 1, 2 e 3 em ordem crescente.");
        return false;
    }

    rotaAtual = [...estacoes];

    ultimaEstacao = null;
    paradasRealizadas = 0;
    trajetoFinalizado = false;

    registrarLog(
        "SISTEMA",
        `Nova rota definida: ${rotaAtual.join(", ")}`
    );

    enviarRota();
    enviarEstacaoParaLEDs(0);

    atualizarPainel();

    return true;
}

// =====================================================
// IDENTIFICAÇÃO DOS DISPOSITIVOS
// =====================================================

server.on("connection", (socket) => {
    registrarLog("CONEXÃO", "Novo dispositivo conectado.");

    socket.on("message", (message) => {
        const mensagem = message.toString();

        // ---------------------------------------------
        // PAINEL WEB
        // ---------------------------------------------

        if (mensagem === "PAINEL_CONECTADO") {
            paineis.add(socket);

            registrarLog("SISTEMA", "Painel web conectado.");

            socket.send(JSON.stringify({
                tipo: "INICIALIZACAO",
                estado: obterEstado(),
                logs
            }));

            return;
        }

        if (paineis.has(socket)) {
            if (mensagem.startsWith("DEFINIR_ROTA:")) {
                const valores = mensagem
                    .replace("DEFINIR_ROTA:", "")
                    .split(",")
                    .map(item => item.trim())
                    .map(item => /^\d+$/.test(item)
                        ? Number(item)
                        : NaN
                    );

                definirRota(valores);
                return;
            }

            return;
        }

        // ---------------------------------------------
        // IDENTIFICAÇÃO DO AGV
        // ---------------------------------------------

        if (mensagem === "ESP32_CONECTADO") {
            esp32AGV = socket;

            registrarLog("SISTEMA", "ESP32 AGV identificado!");

            if (rotaAtual.length > 0) {
                enviarRota();
            }

            atualizarPainel();
            return;
        }

        // ---------------------------------------------
        // IDENTIFICAÇÃO DOS LEDs
        // ---------------------------------------------

        if (mensagem === "LED_ESP32_CONECTADO") {
            esp32LEDs = socket;

            registrarLog("SISTEMA", "ESP32 dos LEDs identificado!");

            if (ultimaEstacao !== null) {
                enviarEstacaoParaLEDs(ultimaEstacao);
            }

            atualizarPainel();
            return;
        }

        // ---------------------------------------------
        // MENSAGENS DO AGV
        // ---------------------------------------------

        if (socket === esp32AGV) {

            if (mensagem === "ROTA_RECEBIDA") {
                registrarLog("AGV", "AGV confirmou o recebimento da rota.");
                atualizarPainel();
                return;
            }

            if (mensagem === "ROTA_FINALIZADA") {
                trajetoFinalizado = true;
                paradasRealizadas = rotaAtual.length;

                registrarLog("SUCESSO", "AGV finalizou o trajeto!");

                enviarEstacaoParaLEDs(0);
                atualizarPainel();
                return;
            }

            if (mensagem.startsWith("PARADA_REALIZADA:")) {
                paradasRealizadas = Math.min(
                    paradasRealizadas + 1,
                    rotaAtual.length
                );

                registrarLog("AGV", `Parada realizada: ${mensagem}`);

                atualizarPainel();
                return;
            }

            const matchEstacao = mensagem.match(/^ESTACAO:([0-3])$/);

            if (matchEstacao) {
                const estacao = Number(matchEstacao[1]);

                registrarLog("AGV", `Estacao atual: ${estacao}`);

                enviarEstacaoParaLEDs(estacao);
                atualizarPainel();
                return;
            }

            registrarLog("AVISO", `Mensagem desconhecida do AGV: ${mensagem}`);
            return;
        }

        // ---------------------------------------------
        // MENSAGENS DOS LEDs
        // ---------------------------------------------

        if (socket === esp32LEDs) {
            registrarLog("LEDs", mensagem);
            return;
        }

        registrarLog("AVISO", "Dispositivo ainda nao identificado.");
    });

    // =================================================
    // DESCONECTAR
    // =================================================

    socket.on("close", () => {
        if (paineis.has(socket)) {
            paineis.delete(socket);
            registrarLog("SISTEMA", "Painel web desconectado.");
        }

        if (esp32AGV === socket) {
            esp32AGV = null;
            registrarLog("AVISO", "AGV desconectado!");
        }

        if (esp32LEDs === socket) {
            esp32LEDs = null;
            registrarLog("AVISO", "ESP32 dos LEDs desconectado!");
        }

        atualizarPainel();
    });

    socket.on("error", (error) => {
        registrarLog("ERRO", `WebSocket: ${error.message}`);
    });
});

// =====================================================
// TERMINAL PARA DEFINIR A ROTA
// =====================================================

const terminal = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

console.log("--------------------------------");
console.log("Digite as estacoes da rota.");
console.log("Exemplo: 1,3");
console.log("--------------------------------");

function solicitarRota() {
    terminal.question("Nova rota: ", (resposta) => {
        const estacoes = resposta
            .split(",")
            .map(item => item.trim())
            .map(item => /^\d+$/.test(item) ? Number(item) : NaN);

        definirRota(estacoes);

        solicitarRota();
    });
}

solicitarRota();
