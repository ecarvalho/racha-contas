# Racha Contas

PWA para dividir contas em grupo. HTML, CSS e JavaScript puros no GitHub Pages; login Google e dados no Firebase (plano gratuito Spark).

| Arquivo | Para quê |
|---|---|
| `index.html`, `style.css`, `app.js` | Tela |
| `logic.js` | Contas em centavos: divisão, saldos, acertos (sem DOM nem Firebase) |
| `data.js` | Login e Firestore |
| `firebase-config.js` | **Onde você cola a configuração do seu projeto** |
| `firestore.rules` | Regras de segurança, para publicar no console |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalação no celular e abertura sem internet |
| `tests/` | Testes da lógica e das regras |

## 1. Criar o projeto no Firebase

Tudo em <https://console.firebase.google.com>. Os nomes dos menus podem mudar um pouco.

1. **Adicionar projeto** → dê um nome. Google Analytics não é necessário. Fique no plano **Spark**; não precisa de cartão.
2. **Authentication** → Começar → **Sign-in method** → **Google** → ativar, escolher o e-mail de suporte e salvar. Não ative outros provedores.
3. **Firestore Database** → Criar banco de dados → **modo de produção**. Escolha a região com calma (ex.: `southamerica-east1`, São Paulo): ela não pode ser trocada depois.
4. **Quem pode criar grupos:** Firestore Database → aba **Dados** → **Iniciar coleção** → ID da coleção `criadores`. Ela fica na raiz do banco, ao lado de `groups`, nunca dentro de um grupo. Crie um documento para cada pessoa autorizada: em **ID do documento**, o e-mail Google dela, **todo em minúsculas**; adicione um campo qualquer, como `nome`. Comece pelo seu.
5. **Regras:** Firestore Database → aba **Regras** → apague o que estiver lá, cole todo o conteúdo de `firestore.rules` → **Publicar**.
6. **Configurações do projeto** (engrenagem) → Seus apps → ícone **Web** `</>` → registre o app, sem Firebase Hosting. Copie os valores do `firebaseConfig` para `firebase-config.js`.
7. **Domínios autorizados:** Authentication → **Settings** → **Authorized domains** → adicione `ecarvalho.github.io` (sem `https://` e sem `/racha-contas`) e o seu domínio próprio, se houver. Sem isso o login falha em produção. Para testar o login real no computador, `localhost` também precisa estar na lista.

### O `firebaseConfig` pode ficar público?

Pode. Ele só identifica o projeto e vai para o navegador de qualquer visitante. Quem protege os dados são as regras do Firestore, por isso **nunca publique o app sem publicar as regras**. O GitHub pode mandar um alerta de "Google API key" exposta; neste caso é esperado.

### Quem consegue usar o app

- **Criar grupos:** só os e-mails da coleção `criadores`. Para autorizar ou tirar alguém, crie ou exclua o documento no console; vale na hora, sem publicar nada. Os grupos que a pessoa já criou continuam.
- **Participar:** quem foi adicionado a um grupo entra e usa normalmente, sem estar na lista.
- **Os demais** conseguem fazer login, mas não criam grupos nem veem nada.

Os e-mails ficam só no seu Firestore, nunca neste repositório. Se a coleção não existir quando as regras forem publicadas, ninguém consegue criar grupos até você criá-la.

## 2. Publicar no GitHub Pages

1. Crie o repositório público `racha-contas` e envie estes arquivos para a raiz da branch `main`.
2. No repositório: **Settings → Pages → Deploy from a branch → `main` / `(root)`**.
3. Em alguns minutos o app abre em <https://ecarvalho.github.io/racha-contas/>.

### Publicar uma versão nova

**Aumente `VERSION` em `sw.js` a cada publicação**, inclusive ao mudar só o `firebase-config.js`. Sem isso, quem já abriu o app continua na versão antiga. Com a versão nova no ar, o app mostra "Tem versão nova" com o botão **Atualizar**. Se o aviso não aparecer, feche o app por completo e abra de novo.

Se `firestore.rules` mudou, publique as regras no console (passo 5 da seção 1) **antes** de publicar o app. O GitHub Pages não faz isso, e com regras antigas o recurso novo é recusado.

## 3. Verificação depois de publicar

- [ ] Abrir a URL pública, entrar com Google, criar um grupo e adicionar os outros e-mails.
- [ ] Entrar com a segunda conta, de um dos adicionados: ela vê o grupo.
- [ ] Entrar com uma conta de fora: ela não vê nada, nem a opção de criar grupo.
- [ ] Lançar despesa nos três modos (igual, porcentagem, valor exato) e conferir os saldos.
- [ ] Editar uma despesa (valor, pagador, divisão) e ver os saldos mudarem.
- [ ] Tocar em **Acertar** e ver os saldos zerarem.
- [ ] Instalar no celular (Android/Chrome: menu → Instalar app; iPhone/Safari: Compartilhar → Adicionar à Tela de Início), abrir pelo ícone e **entrar com Google por ali**.
- [ ] Conferir a tela no modo claro e no escuro do celular.

## Bom saber

- O e-mail do membro precisa ser igual ao da conta Google. `joao.silva@gmail.com` e `joaosilva@gmail.com` caem na mesma caixa, mas para o app são pessoas diferentes.
- Todo membro pode adicionar e remover pessoas e editar ou excluir qualquer despesa, sem histórico do que mudou. Só quem criou o grupo pode excluí-lo, e isso apaga as despesas para todos, sem volta.
- As regras conferem acesso e formato, mas não conseguem somar as partes de uma despesa. Essa soma é garantida pelo app.
- Sem internet o app abre, mas não grava nada.
- Cotas do Spark: o uso de poucos grupos fica muito abaixo do limite diário. Cloud Functions e Storage não são usados.

## Desenvolvimento e testes

Lógica (só precisa do Node):

```
npm test
```

Regras e app com emuladores locais, sem tocar no projeto real. O `firebase-tools` 16 exige Java 25; com Java 17, use a versão 14, como abaixo:

```
npm i --no-save firebase-tools@14 firebase@13 @firebase/rules-unit-testing@6
npm run test:rules
npm run emuladores
```

Com os emuladores rodando, sirva a pasta (`python -m http.server 5180`) e abra <http://localhost:5180/?emulador>. Esse modo só funciona em `localhost`.
