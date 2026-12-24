import { OAuth2Client } from 'google-auth-library';
import type { AppConfig } from '../config.js';
import { Errors } from './errors.js';

export interface VerifiedGoogleIdentity {
  email: string;
  emailVerified: boolean;
  hostedDomain?: string;
}

export interface GoogleTokenVerifier {
  verify(idToken: string): Promise<VerifiedGoogleIdentity>;
}

export class DefaultGoogleTokenVerifier implements GoogleTokenVerifier {
  private readonly client: OAuth2Client;

  constructor(private readonly config: AppConfig) {
    this.client = new OAuth2Client(config.GOOGLE_CLIENT_ID || undefined);
  }

  async verify(idToken: string): Promise<VerifiedGoogleIdentity> {
    if (!this.config.GOOGLE_CLIENT_ID) {
      throw Errors.badRequest('Google sign-in is not configured on this server.');
    }
    const ticket = await this.client.verifyIdToken({
      idToken,
      audience: this.config.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload || !payload.email || !payload.email_verified) {
      throw Errors.unauthorized('Google account email is missing or not verified.');
    }
    const email = payload.email.toLowerCase();
    const allowedDomain = this.config.GOOGLE_ALLOWED_DOMAIN.toLowerCase();
    if (!email.endsWith(`@${allowedDomain}`)) {
      throw Errors.forbidden(`Google sign-in is restricted to @${allowedDomain} accounts.`);
    }
    const hostedDomain = payload.hd?.toLowerCase();
    if (!hostedDomain || hostedDomain !== allowedDomain) {
      throw Errors.forbidden(
        `Google sign-in requires a Google Workspace account hosted on ${allowedDomain}.`,
      );
    }
    return {
      email,
      emailVerified: true,
      hostedDomain: payload.hd,
    };
  }
}
