export const sha256Hex = (input: string): string =>
  new Bun.CryptoHasher("sha256").update(input).digest("hex");

export const hashPassword = (password: string): Promise<string> =>
  Bun.password.hash(password, { algorithm: "argon2id" });

export const verifyPassword = (password: string, hash: string): Promise<boolean> =>
  Bun.password.verify(password, hash);

export type GeneratedDeviceToken = {
  readonly token: string;
  readonly tokenPrefix: string;
  readonly tokenHash: string;
};

const TOKEN_PREFIX_SCHEME = "rzb_";
const TOKEN_RANDOM_BYTES = 24;
const TOKEN_DISPLAY_PREFIX_LENGTH = 12;

export const generateDeviceToken = (): GeneratedDeviceToken => {
  const bytes = new Uint8Array(TOKEN_RANDOM_BYTES);
  crypto.getRandomValues(bytes);
  const encoded = Buffer.from(bytes).toString("base64url");
  const token = `${TOKEN_PREFIX_SCHEME}${encoded}`;
  return {
    token,
    tokenPrefix: token.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH),
    tokenHash: sha256Hex(token),
  };
};
