import type { IncomingMessage, ServerResponse } from 'node:http';

/** The authenticated caller, resolved from the session cookie by AuthGuard. */
export interface AuthContext {
  sessionId: string;
  tenantId: string;
  userId: string;
  /** The user's profile (object/field permissions come from it). */
  profileId: string;
  /** true when the profile is an admin profile (Setup access, full object access). */
  isAdmin: boolean;
}

/**
 * The parts of the Express request the API uses. Typed against node:http so
 * the API does not need @types/express.
 */
export interface HttpRequest extends IncomingMessage {
  ip?: string;
  /** The full path, also inside middleware mounted on a route. */
  originalUrl?: string;
  body?: unknown;
  /** Set by AuthGuard on every authenticated request. */
  auth?: AuthContext;
}

export type HttpResponse = ServerResponse;
