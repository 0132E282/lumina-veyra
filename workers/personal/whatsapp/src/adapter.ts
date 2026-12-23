// WhatsApp personal connector stub. Gated: see ../README.md. Never fabricates data.
export const STATUS = "pending" as const;
export const REASON = "spike not run; session/license/capability unverified";

export class ConnectorPendingError extends Error {
  constructor() {
    super("Connector WhatsApp cá nhân chưa được xác minh; không thể thực hiện thao tác.");
    this.name = "ConnectorPendingError";
  }
}

export function listConversations(): never {
  throw new ConnectorPendingError();
}

export function sendMessage(): never {
  throw new ConnectorPendingError();
}
