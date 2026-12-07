// sessoes-wpp — T50 (PLANO-TELEGRAM.md, "## T50", itens 1 e 2): a conferencia do pedido que chega da ligacao de voz.
// Por que existe: a ligacao e mais uma porta de entrada do Tele Control; quem liga e reconhecido pelo numero na VPS, mas
// a porta da central e aberta e o elo fraco e a origem do pacote. Por isso cada pedido sai assinado na VPS (Ed25519, a
// privada so la) e aqui so passa o pedido no formato do contrato, com o id que bate com a ligacao, o turno e a hora, e
// com a assinatura da chave publica do config.json. Puro: so node:crypto; nunca le arquivo, nunca loga e nunca lanca.
import crypto from 'node:crypto';

/** O id do pedido: `<AAAAMMDDHHMMSS do inicio da ligacao, UTC>-<6 primeiros hex do sha256(ligacao)>-t<turno>`. */
export const RE_ID_LIGACAO = /^\d{14}-[a-z0-9]{6}-t\d{1,3}$/;
/** Tamanho maximo do arquivo do pedido (bytes). */
export const MAX_ARQUIVO_LIGACAO = 64 * 1024;

// As 10 chaves do pedido, na ordem do contrato (o pedido devolvido sai nesta ordem)
const CHAVES = ['versao', 'id', 'ligacao', 'turno', 'aba', 'texto', 'quando', 'origem', 'espera', 'assinatura'];
const LIGACAO_MAX = 120;
const ABA_MAX = 80;
const TEXTO_MAX = 4000;
const TURNO_MAX = 999;
const ESPERA_MAX = 900;
const BYTES_ASSINATURA = 64;
const BYTES_CHAVE = 32;
// O cabecalho DER fixo do SPKI de uma chave publica Ed25519 (RFC 8410): + os 32 bytes crus = a chave no formato spki
const PREFIXO_SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
// Data ISO em UTC terminada em Z (segundos obrigatorios; fracao opcional)
const RE_QUANDO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const RE_PARTES_ID = /^(\d{14})-([a-z0-9]{6})-t(\d{1,3})$/;

/** O texto que a VPS assina: o JSON dos 9 campos, na ordem do contrato (o UTF-8 dele vai pro Ed25519). */
export function textoAssinado(p) {
  return JSON.stringify([p.versao, p.id, p.ligacao, p.turno, p.aba, p.texto, p.quando, p.origem, p.espera]);
}

// Os bytes de um base64 padrao e canonico (o que o Buffer escreve de volta igual: com o "=" do fim, sem espaco nem
// base64url); senao null
function bytesDoBase64(s) {
  if (typeof s !== 'string' || !s) return null;
  const b = Buffer.from(s, 'base64');
  return b.toString('base64') === s ? b : null;
}

/**
 * A chave publica da ligacao: os 32 bytes crus da Ed25519 em base64 -> KeyObject. Qualquer outra coisa (nao e texto,
 * base64 que nao da 32 bytes, PEM, SPKI inteiro) = null. Nunca lanca.
 */
export function chaveDaLigacao(base64) {
  try {
    const cru = bytesDoBase64(base64);
    if (!cru || cru.length !== BYTES_CHAVE) return null;
    return crypto.createPublicKey({ key: Buffer.concat([PREFIXO_SPKI_ED25519, cru]), format: 'der', type: 'spki' });
  } catch {
    return null;
  }
}

const ehObjetoSimples = (x) => {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
};
// Texto de 1 linha (sem \r nem \n) com 1 a `max` pontos de codigo depois de aparar
const umaLinha = (v, max) => {
  if (typeof v !== 'string' || /[\r\n]/.test(v)) return false;
  const n = Array.from(v.trim()).length;
  return n >= 1 && n <= max;
};
const inteiroEntre = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// O formato do contrato (item 2): objeto simples com exatamente as 10 chaves -> a copia delas (lidas 1 vez so, na ordem
// do contrato) se cada uma estiver no tipo e nos limites; senao null
function copiaNoFormato(bruto) {
  if (!ehObjetoSimples(bruto)) return null;
  const ks = Object.keys(bruto);
  if (ks.length !== CHAVES.length || !CHAVES.every((k) => ks.includes(k))) return null;
  const p = Object.fromEntries(CHAVES.map((k) => [k, bruto[k]]));
  return formatoBom(p) ? p : null;
}

function formatoBom(b) {
  const texto = b.texto;
  const assinatura = bytesDoBase64(b.assinatura);
  return b.versao === 1
    && b.origem === 'ligacao'
    && inteiroEntre(b.turno, 1, TURNO_MAX)
    && inteiroEntre(b.espera, 0, ESPERA_MAX)
    && umaLinha(b.aba, ABA_MAX)
    && umaLinha(b.ligacao, LIGACAO_MAX)
    && typeof texto === 'string' && /\S/.test(texto) && Array.from(texto).length <= TEXTO_MAX
    && typeof b.quando === 'string' && RE_QUANDO.test(b.quando) && Number.isFinite(Date.parse(b.quando))
    && assinatura !== null && assinatura.length === BYTES_ASSINATURA
    && typeof b.id === 'string' && RE_ID_LIGACAO.test(b.id);
}

// A hora do id (AAAAMMDDHHMMSS, UTC) em ms; data que nao existe (mes 13, 30/02, 25h) = NaN
function msDaHoraDoId(h) {
  const [a, mes, d, hh, mi, s] = [h.slice(0, 4), h.slice(4, 6), h.slice(6, 8), h.slice(8, 10), h.slice(10, 12), h.slice(12, 14)].map(Number);
  const ms = Date.UTC(a, mes - 1, d, hh, mi, s);
  const volta = new Date(ms).toISOString().slice(0, 19).replace(/\D/g, '');
  return volta === h ? ms : Number.NaN;
}

// O id derivado (item 2): o meio = os 6 primeiros hex do sha256(ligacao); o tN = o turno (sem zero a esquerda); a hora
// do id existe e nao e depois do `quando`
function idBom(b) {
  const m = RE_PARTES_ID.exec(b.id);
  if (!m) return false;
  const meio = crypto.createHash('sha256').update(b.ligacao, 'utf8').digest('hex').slice(0, 6);
  if (m[2] !== meio || m[3] !== String(b.turno)) return false;
  const ms = msDaHoraDoId(m[1]);
  return Number.isFinite(ms) && ms <= Date.parse(b.quando);
}

function assinaturaBoa(b, chave) {
  if (!(chave instanceof crypto.KeyObject)) return false;
  return crypto.verify(null, Buffer.from(textoAssinado(b), 'utf8'), chave, Buffer.from(b.assinatura, 'base64')) === true;
}

/**
 * Confere o pedido da ligacao (`bruto` = o JSON lido do arquivo) com a chave publica (`chave` = o KeyObject do
 * chaveDaLigacao; null = assinatura) -> {ok: true, pedido} (objeto novo so com as 10 chaves, na ordem do contrato) ou
 * {ok: false, motivo}, motivo 'formato' | 'id' | 'assinatura', conferidos nesta ordem. Nunca lanca (leitura que lanca =
 * formato).
 */
export function conferirPedidoLigacao(bruto, chave) {
  let pedido;
  try {
    pedido = copiaNoFormato(bruto);
  } catch {
    pedido = null;
  }
  if (!pedido) return { ok: false, motivo: 'formato' };
  try {
    if (!idBom(pedido)) return { ok: false, motivo: 'id' };
  } catch {
    return { ok: false, motivo: 'id' };
  }
  try {
    if (!assinaturaBoa(pedido, chave)) return { ok: false, motivo: 'assinatura' };
  } catch {
    return { ok: false, motivo: 'assinatura' };
  }
  return { ok: true, pedido };
}
