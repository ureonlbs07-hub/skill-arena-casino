# Skill Arena — MVP de dominó

O MVP oferece salas X1 e salas de duplas (2×2). A monetização continua desligada por padrão; a cobrança PIX existente permanece manual e pode ser ativada separadamente pelo administrador.

## Requisitos

- Node.js 18 ou superior
- PostgreSQL
- Uma chave PIX do recebedor e acesso ao painel administrativo

## Preparar e iniciar

1. Copie `.env.example` para `.env` e preencha `DATABASE_URL` e `ADMIN_PASSWORD`. Para pagamentos manuais opcionais, configure também `PIX_KEY`, `PIX_RECIPIENT` e `PIX_CITY`.
2. Instale as dependências com `npm ci`.
3. Crie/atualize as tabelas com `npm run db:init`.
4. Inicie com `npm start` e abra `http://localhost:3000`.
5. O painel fica em `http://localhost:3000/admin.html`.

O arquivo `.env` contém segredos e não deve ser compartilhado. O ZIP de entrega inclui apenas `.env.example`.

## Modos de jogo

- **X1:** dois jogadores recebem sete pedras cada; as 14 restantes formam o monte, como no fluxo original.
- **Duplas (2×2):** quatro jogadores recebem sete pedras cada, sem monte. Os assentos 0 e 2 formam uma equipe; os assentos 1 e 3, a outra.
- A partida começa pela maior carroça. Se ninguém tiver carroça, começa a pedra de maior soma. O servidor indica e exige essa peça de abertura.
- Os turnos seguem a ordem dos assentos. A mão termina quando alguém baixa todas as pedras ou quando todos passam sem jogada. No bloqueio, vence quem tiver a menor soma de pontos nas pedras restantes; em duplas, soma-se por equipe. Empate de pontos termina empatado.
- O MVP encerra uma partida após uma mão; ainda não há placar acumulado até uma pontuação-alvo.
- Em partidas gratuitas, se um jogador desconectar, a mesa pausa por até 60 segundos. Ao voltar no mesmo navegador, ele reassume o assento e a mão; sem retorno, a partida termina como interrompida, sem vencedor. O estado continua em memória: reiniciar o servidor interrompe a partida.

## Operação do fluxo manual

1. Entre no painel e ative as apostas quando quiser cobrar novas salas.
2. O anfitrião cria uma sala e recebe o QR/código PIX da entrada.
3. Cada participante recebe o próprio PIX.
4. No painel, confira o comprovante e confirme cada pagamento individualmente.
5. O anfitrião só recebe o botão para iniciar depois que todos os participantes da sala estiverem confirmados.

O valor da entrada padrão é R$ 10,00 e pode ser alterado em `settings.entry_fee` no banco. Uma sala guarda a configuração e o valor que estavam ativos quando foi criada; mudar a chave depois não altera salas existentes.

A comissão definida para a casa é de 15% do prêmio reunido (`settings.house_fee`, armazenado como percentual). A configuração não efetua o desconto nem o repasse ao vencedor: o fluxo atual ainda precisa implementar esse cálculo no encerramento da partida.

Pagamentos pendentes de versões antigas que não tenham `player_type` identificando anfitrião/convidado não podem ser confirmados pelo painel novo. Confira esses registros manualmente antes de tratá-los; novas cobranças já gravam essa informação.

## Limites desta versão

- A confirmação do PIX continua manual; não há integração de webhook nem confirmação automática de banco/provedor. O fluxo pago não faz parte da validação inicial de X1 e duplas.
- O servidor não transfere prêmio ao vencedor. A liquidação de prêmio/taxa da casa precisa ser definida antes de usar dinheiro real; o painel legado ainda contém um cartão de saldo que não representa uma liquidação implementada.
- O estado da partida fica na memória do processo. Reiniciar o servidor interrompe partidas em andamento.
- Tokens administrativos são mantidos em memória e expiram quando o servidor reinicia.
- Faça uma cópia de segurança do banco antes de aplicar o esquema atualizado em uma instalação existente. Valide a leitura do QR PIX em um aplicativo bancário antes de abrir o fluxo a jogadores.
