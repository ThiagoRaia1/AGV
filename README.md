# AGV — Veículo Autônomo Guiado

Projeto de um veículo autônomo guiado por linha, com firmware para ESP32, servidor WebSocket em Node.js e painel web para definir rotas e acompanhar o trajeto. Um ESP8266 é previsto para indicar as estações por LEDs.

> **Atenção:** este repositório contém credenciais Wi-Fi no firmware do AGV. Remova-as do código, troque a senha da rede que foi exposta e não versione segredos. Configure credenciais localmente antes de usar o sistema.

## Funcionalidades

- Seguir uma linha usando dois sensores infravermelhos e controlar dois motores.
- Receber rotas com uma a três estações, numeradas de 1 a 3, em ordem crescente.
- Considerar o estoque como destino final obrigatório (quarta marcação física).
- Exibir conexões, rota, progresso e logs em um painel web.
- Enviar a estação atual ao dispositivo indicador por WebSocket.

## Arquitetura

```text
Navegador ── HTTP :8080 / WebSocket :3000 ──┐
ESP32 do AGV ─────────── WebSocket :3000 ───┼── Servidor Node.js
ESP8266 indicador ────── WebSocket :3000 ───┘
```

O servidor está em `esp-estacoes/server/server.js` e serve o painel estático de `esp-estacoes/public/index.html`. O AGV se conecta ao servidor, recebe a rota e comunica as estações e o término do percurso. O indicador deve receber do servidor a estação que deve acender.

## Estrutura

```text
AGV/
├── AGV.ino                         # Firmware de controle do veículo (ESP32)
└── esp-estacoes/
    ├── esp8266/
    │   └── esp8266.ino             # Firmware indicador de estações
    ├── public/
    │   └── index.html              # Painel web
    └── server/
        ├── server.js               # Servidor HTTP e WebSocket
        ├── package.json
        └── package-lock.json
```

## Hardware e pinos

### Veículo (ESP32)

| Componente | GPIO |
|---|---:|
| Sensor infravermelho direito | 33 |
| Sensor infravermelho esquerdo | 32 |
| PWM do motor direito | 27 |
| Motor direito IN1 / IN2 | 25 / 26 |
| PWM do motor esquerdo | 14 |
| Motor esquerdo IN1 / IN2 | 18 / 19 |

A velocidade definida no firmware é `160` de `255`. O nível lógico dos sensores e a compatibilidade do controle PWM dependem da placa, dos sensores e do driver usados; confira a montagem antes de alimentar os motores.

### Indicador (ESP8266, conforme o firmware atual)

| LED | GPIO |
|---|---:|
| Estação 1 | 25 |
| Estação 2 | 26 |
| Estação 3 | 27 |

Use resistores apropriados para os LEDs e confira se a placa escolhida oferece esses GPIOs.

## Requisitos

- Node.js e npm.
- Placa ESP32 para o veículo e placa compatível com o firmware indicador.
- Arduino IDE, ESP32 Arduino Core e biblioteca **WebSockets** de Markus Sattler (`WebSocketsClient`).
- Sensores IR, driver/ponte H e motores compatíveis.
- Computador e dispositivos na mesma rede local; libere as portas TCP `8080` (painel HTTP) e `3000` (WebSocket) no firewall, se necessário.

## Executar o servidor

```bash
cd esp-estacoes/server
npm install
node server.js
```

O servidor escuta em `0.0.0.0:3000` para WebSockets e `0.0.0.0:8080` para HTTP. Acesse `http://localhost:8080` no computador do servidor ou `http://<IP-DO-SERVIDOR>:8080` em outro dispositivo da rede.

O servidor também solicita rotas pelo terminal. Exemplos válidos: `1`, `1,3` e `1,2,3`. As estações precisam ser únicas e estar em ordem crescente. A mesma rota pode ser enviada pelo formulário do painel.

## Configurar e gravar o firmware

### ESP32 do veículo

1. Abra `AGV.ino` no Arduino IDE e selecione uma placa ESP32 compatível.
2. Configure as credenciais Wi-Fi e `SERVER_IP`/`SERVER_PORT` para a rede local. Mantenha os segredos fora do Git (por exemplo, em arquivo de configuração local ignorado pelo Git).
3. Instale a biblioteca WebSockets para Arduino e grave o firmware.
4. Inicie o servidor antes de testar a comunicação e confirme que o IP configurado corresponde ao computador que o executa.

### ESP8266 indicador

O arquivo `esp-estacoes/esp8266/esp8266.ino` também requer as credenciais Wi-Fi e o IP do servidor configurados para sua rede. Configure-os localmente e não publique senhas.

> **Integração a verificar:** o servidor identifica o indicador por `LED_ESP32_CONECTADO` e envia comandos no formato `ESTACAO:<n>` (incluindo `ESTACAO:0` para apagar os LEDs). O firmware indicador versionado atualmente não envia essa identificação e seu manipulador de mensagens aceita apenas um dígito (`1`–`3`). Alinhe o protocolo do firmware e do servidor antes de esperar que o indicador funcione integrado. Além disso, o arquivo do indicador usa `ssid` e `password`, que precisam estar declarados por uma configuração local incluída no sketch.

## Protocolo WebSocket

| Direção | Mensagem | Significado |
|---|---|---|
| AGV → servidor | `ESP32_CONECTADO` | Identifica o veículo |
| AGV → servidor | `ROTA_RECEBIDA` | Confirma o recebimento da rota |
| Servidor → AGV | `ROTA:<n>[,<n>...]` | Envia de uma a três estações |
| AGV → servidor | `ESTACAO:<n>` | Informa o próximo destino; `0` representa estoque |
| AGV → servidor | `PARADA_REALIZADA:<n>` | Informa uma parada concluída |
| AGV → servidor | `ROTA_FINALIZADA` | Sinaliza o fim do percurso |
| Indicador → servidor | `LED_ESP32_CONECTADO` | Identifica o dispositivo indicador |
| Servidor → indicador | `ESTACAO:<n>` | Acende a estação indicada; `0` apaga todas |
| Painel → servidor | `PAINEL_CONECTADO` | Registra a conexão do painel |
| Painel → servidor | `DEFINIR_ROTA:<n>,<n>` | Define uma rota pela interface web |

## Operação do AGV

O firmware usa os estados `AGUARDANDO_ROTA`, `SEGUINDO_LINHA`, `PARADO_NA_ESTACAO` e `SAINDO_DA_ESTACAO`. Os motores permanecem desligados enquanto não há rota ou conexão. O veículo aguarda dois segundos em cada destino; após as estações solicitadas, segue até a quarta marcação, que corresponde ao estoque.

## Segurança e solução de problemas

- **Credenciais expostas:** troque imediatamente a senha Wi-Fi que já foi incluída no histórico do repositório. Apagar a senha do arquivo atual não remove cópias em commits anteriores; considere também reescrever o histórico se necessário.
- **Dispositivos sem conexão:** confirme que todos estão na mesma rede, que `SERVER_IP` aponta para o computador correto e que as portas `3000` e `8080` estão acessíveis.
- **Painel indisponível:** confirme que o servidor iniciou sem erro e acesse a porta HTTP `8080`.
- **Indicador sem resposta:** além das credenciais e do endereço do servidor, resolva a diferença de protocolo descrita acima.
- **Motores:** teste primeiro com as rodas suspensas e confira polaridade, alimentação e GPIOs antes de colocar o veículo no percurso.

## Melhorias possíveis

- Extrair as configurações privadas dos sketches e fornecer exemplos sem segredos.
- Alinhar e testar o protocolo do indicador com o servidor.
- Adicionar reconexão e persistência segura do estado da rota.
- Incluir sensores de obstáculos, telemetria e testes automatizados.
