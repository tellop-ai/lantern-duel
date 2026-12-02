# Lantern Duel

Lantern Duel is a card battle game on Stellar's test network. Collect creature cards that you own as tokens on the test network, pick four of them and duel the computer turn by turn across four lanes. The game's contract plays every battle and records its result, and a win gives a prize card. Packs cost test XLM, which has no real value. Connect Varial, set to the test network, to buy packs and battle; without a wallet the app shows the rules and an example battle.

This app was made with Tellop, the app builder by Pathnomic Labs, on Tellop's
Stellar starting kit: Next.js and React, with Node's own SQLite for what the app
keeps and Stellar's JavaScript library for Stellar's test network.
It is published under the Apache License 2.0 (`LICENSE`).

## Stellar's test network only

The app uses Stellar's test network, with test XLM, which has no real value.
Never use the app or its contracts on Stellar's main network.

- The wallet is Varial (once called Freighter), a browser extension. Varial
  must be set to Stellar's test network too.
- Friendbot, the test network's own service, gives free test XLM to a new
  account.
- Stellar resets the test network from time to time. After a reset, its
  accounts and published contracts are gone.
- The kit's Stellar code is in `lib/stellar/`, and `lib/stellar/index.ts`
  says what each file there does.
- `docs/stellar/` is the app's guide to its Stellar parts, written for the AI
  that builds the app in Tellop. Start with `docs/stellar/INDEX.md`.

## Run it outside Tellop

You need Node.js 24 and pnpm 11.

```sh
pnpm install
pnpm dev
```

Then open <http://localhost:3000>. For the finished app, run `pnpm build` and
then `pnpm start`. To try the app's Stellar parts, open it in a browser with
Varial set to Stellar's test network.

## Where the app keeps things

- What people save in the app goes into `.data/app.db`.
- Photos and files that people add go into `.data/files/`. Inside Tellop,
  Tellop keeps them for the app; outside Tellop they are ordinary files in that
  folder, so keep a copy of `.data/` when you keep a copy of the app.
- Outside Tellop, a photo or a video shows only in a browser that can show it
  as it is (Safari shows an iPhone's HEIC photos; Chrome does not). In other
  browsers the app offers the original as a download.
- `.data/` is never part of this repository: `.gitignore` leaves it out, and
  the app starts empty.

## Private values

The app never reads a private value, such as a password or a service key, from
a file, and it refuses to start while a `.env` file exists
(`lib/guard-no-plaintext-secrets.mjs`). Give a private value to the app as an
environment variable when you start it.

## Contracts

Tellop does not check contracts. The app's contracts run only on Stellar's test
network, with test XLM of no real value.

- If the app has contracts of its own, each one is in its own folder,
  `contracts/<name>/`: a Rust project with its own tests (`src/test.rs`).
- When the app has them, `stellar/` holds the app's Stellar settings and the
  values that each contract is published with.
- This repository holds no record of a published contract of the app's own.
  Inside Tellop, the person publishes the app's contracts to the test network
  from Tellop's Stellar page. Until then, the app has none of its own to call.

To test a contract, you need Rust. In that contract's folder, run:

```sh
cargo test
```

## Test it

```sh
pnpm test
pnpm typecheck
```

## Türkçe

Bu uygulama, Pathnomic Labs’in uygulama yapıcısı Tellop ile, Tellop’un Stellar
başlangıç kitinin üzerinde yapıldı. Apache License 2.0 ile yayımlanır (`LICENSE`).

Uygulama Stellar’ın test ağını kullanır ve test XLM ile çalışır. Test XLM’nin
gerçek bir değeri yoktur. Uygulamayı ve sözleşmelerini asla Stellar’ın ana
ağında kullanmayın.

- Cüzdan, eski adı Freighter olan Varial’dır (bir tarayıcı eklentisi). Varial
  da Stellar’ın test ağına ayarlı olmalıdır.
- Test ağının kendi hizmeti Friendbot, yeni bir hesaba ücretsiz test XLM verir.
- Stellar test ağını zaman zaman sıfırlar. Sıfırlamadan sonra ağdaki hesaplar ve
  yayımlanmış sözleşmeler silinir.
- Kitin Stellar kodu `lib/stellar/` klasöründedir. `lib/stellar/index.ts`,
  oradaki her dosyanın ne yaptığını söyler.
- `docs/stellar/`, uygulamanın Stellar bölümlerini anlatan rehberdir. Tellop
  içinde uygulamayı yapan yapay zekâ için yazıldı. `docs/stellar/INDEX.md`
  ile başlayın.

Tellop sözleşmeleri kontrol etmez. Uygulamanın sözleşmeleri yalnızca Stellar’ın
test ağında, gerçek değeri olmayan test XLM ile çalışır.

- Uygulamanın kendi sözleşmeleri varsa her biri kendi klasöründedir:
  `contracts/<ad>/`. Her biri, kendi testleri (`src/test.rs`) olan bir Rust
  projesidir. Bir sözleşmeyi test etmek için Rust gerekir: o sözleşmenin
  klasöründe `cargo test` komutunu çalıştırın.
- Uygulamada varsa, `stellar/` klasöründe uygulamanın Stellar ayarları ve her
  sözleşmenin yayımlanırken aldığı değerler durur.
- Bu depoda, uygulamanın kendi sözleşmelerinden yayımlanmış birinin kaydı
  yoktur. Tellop içinde kişi, uygulamanın sözleşmelerini Tellop’un Stellar
  sayfasından test ağında yayımlar. O zamana kadar uygulamanın çağıracağı kendi
  sözleşmesi olmaz.

Tellop dışında çalıştırmak için Node.js 24 ve pnpm 11 gerekir:

```sh
pnpm install
pnpm dev
```

Sonra <http://localhost:3000> adresini açın. Bitmiş uygulama için önce
`pnpm build`, sonra `pnpm start` komutunu çalıştırın. Uygulamanın Stellar
bölümlerini denemek için onu, Varial’ı Stellar’ın test ağına ayarladığınız bir
tarayıcıda açın. Testler için `pnpm test` ve `pnpm typecheck` komutlarını
çalıştırın.

- İnsanların uygulamaya kaydettikleri `.data/app.db` dosyasında durur.
- Eklenen fotoğraflar ve dosyalar `.data/files/` klasöründe durur. Tellop
  içinde onları Tellop saklar; Tellop dışında o klasördeki sıradan dosyalardır.
  Uygulamanın bir kopyasını saklarken `.data/` klasörünün de kopyasını saklayın.
- Tellop dışında bir fotoğraf ya da video, yalnızca onu olduğu gibi gösterebilen
  bir tarayıcıda görünür (Safari iPhone’un HEIC fotoğraflarını gösterir, Chrome
  göstermez). Diğer tarayıcılarda uygulama, aslını indirilecek bir dosya olarak
  sunar.
- `.data/` bu depoya hiç girmez (`.gitignore` onu dışarıda bırakır) ve
  uygulama boş başlar.
- Uygulama gizli bir değeri (bir parola ya da bir servis anahtarı) dosyadan
  okumaz ve bir `.env` dosyası varken açılmaz. Gizli bir değeri, uygulamayı
  başlatırken bir ortam değişkeni olarak verin.
