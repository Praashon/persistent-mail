export interface Env {
  MAIL_DOMAIN: string;
  WEBHOOK_URL: string;
  EMAIL_WEBHOOK_SECRET: string;
  MAX_RAW_EMAIL_BYTES?: string;
}

const worker: ExportedHandler<Env> = {
  async email(message) {
    message.setReject("Email ingress worker stub is not yet implemented.");
  },
};

export default worker;
