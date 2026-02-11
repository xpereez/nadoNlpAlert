require("dotenv").config();

const NLP_TOKEN_PRODUCT_ID = 11;
const GATEWAY_URLS = {
  mainnet: "https://gateway.prod.nado.xyz/v1/query",
  testnet: "https://gateway.test.nado.xyz/v1/query",
};

const {
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID,
  NLP_DEPOSIT_THRESHOLD,
  POLL_INTERVAL_MS,
  NETWORK,
} = process.env;

const GATEWAY_URL = GATEWAY_URLS[NETWORK] || GATEWAY_URLS.mainnet;

let wasAboveThreshold = true;

function x18ToNumber(x18Str) {
  const val = BigInt(x18Str);
  const abs = val < 0n ? -val : val;
  const reduced = Number(abs / 10n ** 12n);
  const result = reduced / 1e6;
  return val < 0n ? -result : result;
}

function formatUsd(num) {
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

async function queryNlpPoolInfo() {
  const res = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept-Encoding": "gzip",
    },
    body: JSON.stringify({ type: "nlp_pool_info" }),
  });

  if (!res.ok) {
    throw new Error(`Gateway returned ${res.status}: ${await res.text()}`);
  }

  return res.json();
}

function extractTotalDeposits(poolInfo) {
  const pool = poolInfo.data.nlp_pools[0];
  const nlpProduct = pool.subaccount_info.spot_products.find(
    (p) => p.product_id === NLP_TOKEN_PRODUCT_ID
  );

  if (!nlpProduct) {
    throw new Error("NLP token product (product_id 11) not found in pool info");
  }

  // TVL = total NLP tokens * NLP token oracle price
  const totalTokens = BigInt(nlpProduct.state.total_deposits_normalized);
  const priceX18 = BigInt(nlpProduct.oracle_price_x18);
  // Both are x18, so multiply then divide by 10^18 to keep result in x18
  const tvlX18 = (totalTokens * priceX18) / 10n ** 18n;
  return x18ToNumber(tvlX18.toString());
}

async function sendTelegramAlert(message) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      parse_mode: "Markdown",
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram API error ${res.status}: ${body}`);
  }
}

async function checkAndAlert() {
  const threshold = Number(NLP_DEPOSIT_THRESHOLD);

  try {
    const poolInfo = await queryNlpPoolInfo();
    const totalDeposits = extractTotalDeposits(poolInfo);
    const isAbove = totalDeposits >= threshold;

    const timestamp = new Date().toLocaleTimeString();
    console.log(
      `[${timestamp}] NLP deposits: $${formatUsd(totalDeposits)} | Threshold: $${formatUsd(threshold)} | ${isAbove ? "FULL" : "SPACE AVAILABLE"}`
    );

    if (wasAboveThreshold && !isAbove) {
      await sendTelegramAlert(
        `🟢 *NLP Vault has space!*\n\nTotal deposits: $${formatUsd(totalDeposits)}\nThreshold: $${formatUsd(threshold)}\nSpace: ~$${formatUsd(threshold - totalDeposits)}`
      );
      console.log("  -> Alert sent: space available");
    } else if (!wasAboveThreshold && isAbove) {
      await sendTelegramAlert(
        `🔴 *NLP Vault is full again*\n\nTotal deposits: $${formatUsd(totalDeposits)}\nThreshold: $${formatUsd(threshold)}`
      );
      console.log("  -> Alert sent: vault full again");
    }

    wasAboveThreshold = isAbove;
  } catch (err) {
    console.error(`[${new Date().toLocaleTimeString()}] Error: ${err.message}`);
  }
}

function main() {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID || !NLP_DEPOSIT_THRESHOLD) {
    console.error(
      "Missing required env vars. Copy .env.example to .env and fill in values."
    );
    process.exit(1);
  }

  const interval = Number(POLL_INTERVAL_MS) || 30000;

  const network = NETWORK || "mainnet";
  console.log(`Nado NLP Deposit Alert Bot started (${network})`);
  console.log(`  Gateway: ${GATEWAY_URL}`);
  console.log(`  Threshold: $${formatUsd(Number(NLP_DEPOSIT_THRESHOLD))}`);
  console.log(`  Poll interval: ${interval / 1000}s`);
  console.log("");

  checkAndAlert();
  setInterval(checkAndAlert, interval);
}

main();
