// Old proof wording is stored alongside the verified transaction. Render existing records in English.
export function englishValue(value: string) {
  return value
    .replace(" · blok ", " · block ")
    .replace(
      "Bankr mencatat token, hash, kreator dan pool yang sama. Base mengonfirmasi mint dan Initialize pada blok safe.",
      "Bankr confirmed the token, transaction hash, creator, and pool. Base confirmed the mint and pool initialization in a safe block.",
    )
    .replace(
      " Logo belum tercatat di indeks Bankr.",
      " The logo has not appeared in the Bankr index.",
    );
}
