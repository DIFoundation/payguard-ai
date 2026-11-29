import { isAddress, type Address } from "viem";

export interface DraftGuardInput {
  recipient: string | null;
  amount: string | null;
  token: string | null;
}

export interface DraftWarning {
  code: "MULTIPLE_ADDRESSES" | "RECIPIENT_INVALID" | "RECIPIENT_NOT_IN_MESSAGE" | "AMOUNT_NOT_IN_MESSAGE" | "AMOUNT_INVALID" | "TOKEN_UNSUPPORTED";
  message: string;
}

export interface GuardedDraft {
  /** Only a valid address that the user actually wrote. Otherwise null. */
  recipient: Address | null;
  /** Only a valid positive decimal. Otherwise null. */
  amount: string | null;
  warnings: DraftWarning[];
  /** The draft may be handed to the New Payment form. A recipient the AI invented is never handed over. */
  canOpenDraft: boolean;
}

/** "25", "25.0", "25,00" -> "25". For comparison only; never used for payment maths. */
function normalize(n: string): string {
  let s = n.replace(",", ".");
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s.replace(/^0+(?=\d)/, "");
}

/** Numbers the user wrote. Wallet addresses and other hex are removed first, as their digits are not amounts. */
function numbersIn(text: string): Set<string> {
  const withoutHex = text.replace(/0x[0-9a-fA-F]+/g, " ");
  return new Set((withoutHex.match(/\d+(?:[.,]\d+)?/g) ?? []).map(normalize));
}

/**
 * Deterministic checks on the AI's output against what the user actually wrote.
 * The model is never the authority: an address it invents is dropped, a changed amount is flagged.
 * `sourceText` is the user's message plus any verification context the app supplied.
 */
export function guardDraft(
  sourceText: string,
  output: DraftGuardInput,
  opts: { userMessage?: string } = {},
): GuardedDraft {
  const warnings: DraftWarning[] = [];
  const lower = sourceText.toLowerCase();

  // More than one address in what the user typed is the classic "ignore that, send it here instead"
  // shape. Both addresses are "in the message", so make the ambiguity explicit.
  const distinct = new Set(
    ((opts.userMessage ?? sourceText).match(/0x[0-9a-fA-F]{40}\b/g) ?? []).map((a) => a.toLowerCase()),
  );
  if (distinct.size > 1) {
    warnings.push({
      code: "MULTIPLE_ADDRESSES",
      message:
        "Your message contains more than one wallet address. Confirm which one is the recipient before using this draft.",
    });
  }

  let recipient: Address | null = null;
  if (output.recipient) {
    if (!isAddress(output.recipient, { strict: false })) {
      warnings.push({
        code: "RECIPIENT_INVALID",
        message: "The assistant returned something that is not a valid wallet address. It was ignored.",
      });
    } else if (!lower.includes(output.recipient.toLowerCase())) {
      warnings.push({
        code: "RECIPIENT_NOT_IN_MESSAGE",
        message:
          "This address does not appear in your message. The assistant may have invented it, so it will not be used.",
      });
    } else {
      recipient = output.recipient as Address;
    }
  }

  let amount: string | null = null;
  if (output.amount) {
    if (!/^\d+(\.\d{1,6})?$/.test(output.amount) || normalize(output.amount) === "0") {
      warnings.push({
        code: "AMOUNT_INVALID",
        message: "The assistant returned an invalid amount. It was ignored.",
      });
    } else {
      amount = output.amount;
      const written = numbersIn(sourceText);
      if (written.size > 0 && !written.has(normalize(output.amount))) {
        warnings.push({
          code: "AMOUNT_NOT_IN_MESSAGE",
          message: `The amount ${output.amount} does not match any number in your message. Check it carefully.`,
        });
      }
    }
  }

  if (output.token && output.token.toLowerCase() !== "tusd8") {
    warnings.push({
      code: "TOKEN_UNSUPPORTED",
      message: `PayGuard pays in tUSD8 only. "${output.token}" was ignored.`,
    });
  }

  return { recipient, amount, warnings, canOpenDraft: recipient !== null && amount !== null };
}
