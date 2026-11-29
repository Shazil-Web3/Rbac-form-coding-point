// E-mail sender (SparkPost SMTP) used for invitations and notifications.
import nodemailer from "nodemailer";

export const transporter = nodemailer.createTransport({
  host: "smtp.sparkpostmail.com",
  port: 2525,
  secure: false, // STARTTLS encryption
  auth: {
    user: "SMTP_Injection",
    pass: process.env.SPARKPOST_PASSWORD,
  },
  // Additional options for better compatibility
  tls: {
    ciphers: "SSLv3",
  },
});

/** Checks the SMTP login in the background; a failure only logs a warning and never stops the server. */
export function verifyMailTransporterInBackground(): void {
  setImmediate(() => {
    transporter.verify((error) => {
      if (error) {
        console.warn("SMTP configuration warning:", error.message);
      } else {
        console.log("SMTP server is ready to take our messages");
      }
    });
  });
}
