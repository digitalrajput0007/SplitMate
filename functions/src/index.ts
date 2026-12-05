import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { defineSecret } from "firebase-functions/params";

import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getMessaging } from "firebase-admin/messaging";
import { Timestamp } from "firebase-admin/firestore";


import * as SibApiV3Sdk from "sib-api-v3-sdk";

// ✅ INIT
initializeApp();

const db = getFirestore();
const auth = getAuth();
const messaging = getMessaging();

// ================= SECRETS =================
const BREVO_API_KEY = defineSecret("BREVO_API_KEY");
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

// ================= REUSABLE OTP EMAIL TEMPLATE GENERATOR =================
export function generateOTPEmailHTML(options: { mode: 'signup' | 'reset' | string; otp: string }) {
  const isSignup = options.mode === 'signup';

  const subject = isSignup
    ? `${options.otp} is your SplitMate verification code`
    : `${options.otp} is your SplitMate password reset code`;

  const preheader = isSignup
    ? `Enter ${options.otp} to verify your email address. Valid for 10 minutes.`
    : `Enter ${options.otp} to reset your SplitMate password. Valid for 10 minutes.`;

  const badgeLabel = isSignup ? "EMAIL VERIFICATION" : "PASSWORD RESET";

  const heading = isSignup
    ? "Verify your email address"
    : "Reset your password";

  const bodyLine1 = isSignup
    ? "Welcome to SplitMate!"
    : "We received a request to reset your SplitMate account password.";

  const bodyLine2 = isSignup
    ? "Enter the 6-digit verification code below in the app to finish creating your account."
    : "Enter the 6-digit security code below in the app to set a new password.";

  const additionalMessage = isSignup
    ? "Didn't try to create a SplitMate account? You can safely ignore this email—no account will be created without entering this code."
    : "Didn't request a password reset? You can safely ignore this email. Your password will remain unchanged.";

  const year = new Date().getFullYear();

  const textContent = [
    `${heading}`,
    ``,
    `${bodyLine1}`,
    `${bodyLine2}`,
    ``,
    `Your verification code: ${options.otp}`,
    `Expires in: 10 minutes`,
    `Security tip: Never share this code with anyone. SplitMate will never call or message you asking for it.`,
    ``,
    `${additionalMessage}`,
    ``,
    `Need help? Contact us at support@fyndralabs.com`,
    `Website: https://www.fyndralabs.com/products/splitmate`,
    `Privacy Policy: https://www.fyndralabs.com/products/splitmate/privacy`,
    `Terms of Service: https://www.fyndralabs.com/products/splitmate/terms`,
    `FAQ: https://www.fyndralabs.com/products/splitmate#faq`,
    ``,
    `© ${year} SplitMate by Fyndra Labs`,
  ].join("\n");

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${subject}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin: 0; padding: 0; background-color: #F1F5F9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <!-- Hidden Inbox Preheader -->
  <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; mso-hide: all;">
    ${preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #F1F5F9; padding: 36px 16px;">
    <tr>
      <td align="center">
        <!--[if mso]>
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="560">
        <tr>
        <td>
        <![endif]-->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 560px; margin: 0 auto; background-color: #FFFFFF; border-radius: 20px; border: 1px solid #E2E8F0; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.06);">
          <!-- TOP BRAND ACCENT -->
          <tr>
            <td style="height: 5px; background-color: #0065F2; font-size: 0; line-height: 0;">&nbsp;</td>
          </tr>

          <!-- HEADER -->
          <tr>
            <td align="center" style="padding: 32px 32px 18px 32px; text-align: center;">
              <img
                src="https://ik.imagekit.io/splitmateapp/notification_large.png"
                alt="SplitMate"
                width="56"
                height="56"
                style="display: block; margin: 0 auto 12px auto; width: 56px; height: 56px; border-radius: 14px; object-fit: contain; border: 0; outline: none; text-decoration: none;"
              />
              <span style="display: inline-block; background-color: #EFF6FF; color: #0065F2; font-size: 11px; font-weight: 700; letter-spacing: 1px; padding: 5px 12px; border-radius: 999px; border: 1px solid #DBEAFE;">
                ${badgeLabel}
              </span>
            </td>
          </tr>

          <!-- BODY CONTENT -->
          <tr>
            <td style="padding: 4px 36px 32px 36px;">
              <h1 style="margin: 0 0 12px 0; font-size: 24px; line-height: 32px; font-weight: 800; color: #0F172A; letter-spacing: -0.4px; text-align: center;">
                ${heading}
              </h1>

              <p style="margin: 0 0 6px 0; font-size: 15px; line-height: 24px; color: #334155; font-weight: 600; text-align: center;">
                ${bodyLine1}
              </p>
              <p style="margin: 0 0 26px 0; font-size: 15px; line-height: 23px; color: #475569; text-align: center;">
                ${bodyLine2}
              </p>

              <!-- OTP CONTAINER -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #F8FAFC; border: 1.5px solid #BFDBFE; border-radius: 14px; margin-bottom: 18px;">
                <tr>
                  <td style="padding: 22px 16px; text-align: center;">
                    <p style="margin: 0 0 8px 0; font-size: 11px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: #64748B;">
                      One-Time Verification Code
                    </p>
                    <div style="font-family: 'SF Mono', Consolas, 'Liberation Mono', Menlo, Courier, monospace; font-size: 38px; line-height: 44px; font-weight: 800; letter-spacing: 10px; color: #0065F2; margin: 0; padding-left: 10px;">
                      ${options.otp}
                    </div>
                  </td>
                </tr>
              </table>

              <p style="margin: 0 0 20px 0; font-size: 13px; color: #475569; font-weight: 600; text-align: center;">
                Expires in 10 minutes
              </p>

              <!-- SECURITY CALLOUT -->
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: 10px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 12px 16px; text-align: center;">
                    <p style="margin: 0; font-size: 13px; line-height: 19px; color: #991B1B; font-weight: 600;">
                      Never share this code with anyone. SplitMate support will never ask you for your OTP.
                    </p>
                  </td>
                </tr>
              </table>

              <p style="margin: 0; font-size: 13px; line-height: 20px; color: #64748B; border-top: 1px solid #E2E8F0; padding-top: 18px; text-align: center;">
                ${additionalMessage}
              </p>
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td style="padding: 24px 32px; background-color: #F8FAFC; border-top: 1px solid #E2E8F0; text-align: center;">
              <p style="margin: 0 0 4px 0; font-size: 14px; font-weight: 700; color: #1E293B;">
                SplitMate &bull; Spend, Split, Settle.
              </p>
              <p style="margin: 0 0 14px 0; font-size: 12px; color: #64748B;">
                Need help? <a href="mailto:support@fyndralabs.com" style="color: #0065F2; text-decoration: none; font-weight: 600;">support@fyndralabs.com</a>
              </p>

              <p style="margin: 0 0 12px 0; font-size: 12px; line-height: 20px; color: #64748B;">
                <a href="https://www.fyndralabs.com/products/splitmate" style="color: #0065F2; text-decoration: none; font-weight: 500;">Website</a> &nbsp;&bull;&nbsp;
                <a href="https://www.fyndralabs.com/products/splitmate/privacy" style="color: #0065F2; text-decoration: none; font-weight: 500;">Privacy Policy</a> &nbsp;&bull;&nbsp;
                <a href="https://www.fyndralabs.com/products/splitmate/terms" style="color: #0065F2; text-decoration: none; font-weight: 500;">Terms</a> &nbsp;&bull;&nbsp;
                <a href="https://www.fyndralabs.com/products/splitmate#faq" style="color: #0065F2; text-decoration: none; font-weight: 500;">Help &amp; FAQ</a>
              </p>

              <p style="margin: 0; font-size: 11px; color: #94A3B8;">
                &copy; ${year} Fyndra Labs. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
        <!--[if mso]>
        </td>
        </tr>
        </table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, htmlContent, textContent };
}

// ================= SEND OTP (HTTP onRequest) =================
// Merged logic from sendOTPEmail and sendOTPEmailTest
export const sendOTPEmailTest = onRequest({ cors: true, secrets: [BREVO_API_KEY] }, async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).send();
    return;
  }

  try {
    const email = req.body?.email?.toString().trim().toLowerCase();
    const mode = req.body?.mode || 'none'; // 'signup' | 'reset' | 'none'
    console.log(`[OTP] Request for: ${email}, Mode: ${mode}`);

    if (!email || !email.includes("@")) {
      res.status(400).json({ error: "Valid email required" });
      return;
    }

    // ✅ ACCOUNT EXISTENCE & PROVIDER CHECKS
    if (mode === 'signup') {
      try {
        const existingUserRecord = await auth.getUserByEmail(email);
        const providers = existingUserRecord.providerData.map((p) => p.providerId);
        if (providers.includes('google.com') && !providers.includes('password')) {
          res.status(400).json({
            error: 'This email is already registered using Google Sign-In. Please sign in using "Continue with Google".',
          });
          return;
        }
        res.status(400).json({ error: "An account with this email already exists. Please sign in instead." });
        return;
      } catch (e: any) {
        if (e.code !== 'auth/user-not-found') throw e;
        // User not found = Good for signup
      }
    } else if (mode === 'reset') {
      try {
        const existingUserRecord = await auth.getUserByEmail(email);
        const providers = existingUserRecord.providerData.map((p) => p.providerId);
        if (providers.includes('google.com') && !providers.includes('password')) {
          res.status(400).json({
            error: 'This email is registered using Google Sign-In. It does not have a separate password. Please sign in using "Continue with Google".',
          });
          return;
        }
      } catch (e: any) {
        if (e.code === 'auth/user-not-found') {
          res.status(404).json({ error: "No account found with this email. Please sign up first." });
          return;
        }
        throw e;
      }
    }

    const now = Date.now();

    // --- RATE LIMITING (3 per 30 mins) ---
    const limitRef = db.collection("otpRateLimits").doc(email);
    const WINDOW_MS = 30 * 60 * 1000;

    const rateLimitExceeded = await db.runTransaction(async (transaction) => {
      const limitDoc = await transaction.get(limitRef);
      const limitData = limitDoc.data();

      if (!limitDoc.exists || (now - (limitData?.windowStart || 0) > WINDOW_MS)) {
        transaction.set(limitRef, { count: 1, windowStart: now });
        return false;
      } else {
        if (limitData?.count >= 3) {
          return true;
        }
        transaction.update(limitRef, { count: (limitData?.count || 0) + 1 });
        return false;
      }
    });

    if (rateLimitExceeded) {
      res.status(429).json({ error: "Too many requests. Please try after some time." });
      return;
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    console.log(`[OTP] Generated: ${otp} for ${email}`);

    // Save to Firestore with 10 min expiration
    await db.collection("otp_verifications").doc(email).set({
      email,
      otp,
      expiresAt: Timestamp.fromMillis(Date.now() + 10 * 60 * 1000),
      verified: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    // Send Email
    const apiKeyVal = BREVO_API_KEY.value();
    if (!apiKeyVal) {
      console.error("[OTP] BREVO_API_KEY is not set!");
      throw new Error("Email service configuration error");
    }

    const defaultClient = SibApiV3Sdk.ApiClient.instance;
    const apiKey = defaultClient.authentications["api-key"];
    apiKey.apiKey = apiKeyVal;
    const apiInstance = new SibApiV3Sdk.TransactionalEmailsApi();

    const emailData = generateOTPEmailHTML({ mode, otp });

    const sendSmtpEmail = new SibApiV3Sdk.SendSmtpEmail();
    sendSmtpEmail.subject = emailData.subject;
    sendSmtpEmail.htmlContent = emailData.htmlContent;
    sendSmtpEmail.textContent = emailData.textContent;
    sendSmtpEmail.sender = { name: "SplitMate", email: "splitmate@fyndralabs.com" };
    sendSmtpEmail.to = [{ email }];

    try {
      await apiInstance.sendTransacEmail(sendSmtpEmail);
      console.log(`[OTP] Email sent successfully to ${email}`);
      res.json({ success: true });
    } catch (emailErr: any) {
      console.error("[OTP] Brevo API Error:", emailErr?.response?.body || emailErr?.response?.text || emailErr?.message || emailErr);
      const detail = emailErr?.response?.body?.message || emailErr?.response?.text || emailErr?.message || "Failed to send OTP email";
      res.status(500).json({ error: typeof detail === 'string' ? detail : JSON.stringify(detail) });
      return;
    }
  } catch (error: any) {
    console.error("[OTP] sendOTPEmailTest error:", error);
    res.status(500).json({ error: error.message || "Failed to send OTP" });
  }
});

// ================= VERIFY OTP (HTTP onRequest) =================
export const verifyOTP = onRequest({ cors: true }, async (req, res) => {
  // Handle pre-warm / OPTIONS ping instantly
  if (req.method === 'OPTIONS') {
    res.status(204).send();
    return;
  }

  try {
    const email = req.body?.email?.toString().trim().toLowerCase();
    const code = req.body?.otp?.toString().trim();

    if (!email || !code) {
      res.status(400).json({ error: "Email and OTP required" });
      return;
    }

    console.log(`[OTP] Verifying: ${email}, Code Provided: ${code}`);

    const otpRef = db.collection("otp_verifications").doc(email);
    const snap = await otpRef.get();

    if (!snap.exists) {
      res.status(404).json({ error: "No active OTP found. Please request a new one." });
      return;
    }

    const otpData = snap.data();
    const expiryMs = otpData?.expiresAt?.toMillis() || 0;
    const nowMs = Date.now();

    console.log(`[OTP] Checking Expiry - Now: ${nowMs}, Expiry: ${expiryMs}, Diff: ${expiryMs - nowMs}ms`);

    // Check expiration using Timestamp.toMillis() with a 10s grace period for clock drift
    if (nowMs > (expiryMs + 10000)) {
      console.log(`[OTP] EXPIRED: ${email}. Now: ${nowMs}, Expiry: ${expiryMs}`);
      otpRef.delete().catch(() => { });
      res.status(400).json({ error: "OTP expired. Please request a new one." });
      return;
    }

    if (otpData?.otp !== code) {
      console.log(`[OTP] Mismatch: Expected ${otpData?.otp}, Got ${code}`);
      res.status(400).json({ error: "Invalid OTP" });
      return;
    }

    // Success - Mark as verified asynchronously without delaying client HTTP response
    otpRef.update({
      verified: true,
      verifiedAt: FieldValue.serverTimestamp()
    }).catch(e => console.warn("[OTP] Background doc update error:", e));

    console.log(`[OTP] SUCCESS: ${email} verified`);
    res.json({ success: true });
  } catch (error: any) {
    console.error("[OTP] verifyOTP error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ================= RESET PASSWORD WITH OTP (Callable) =================
export const resetPasswordWithOTP = onCall(async (request) => {
  const email = request.data?.email?.toString().trim().toLowerCase();
  const newPassword = request.data?.newPassword;

  if (!email || !newPassword) {
    throw new HttpsError("invalid-argument", "Email and newPassword are required.");
  }

  if (newPassword.length < 6) {
    throw new HttpsError("invalid-argument", "Password must be at least 6 characters.");
  }

  console.log(`[OTP] Resetting password for: ${email}`);

  const otpRef = db.collection("otp_verifications").doc(email);
  const snap = await otpRef.get();

  if (!snap.exists) {
    throw new HttpsError("failed-precondition", "OTP verification required. Please verify your OTP again.");
  }

  const otpData = snap.data();
  const expiryMs = otpData?.expiresAt.toMillis();
  const nowMs = Date.now();

  if (!otpData?.verified) {
    throw new HttpsError("failed-precondition", "OTP verification required.");
  }

  // Check if still not expired with a 10s grace period
  if (nowMs > (expiryMs + 10000)) {
    console.log(`[OTP] EXPIRED during reset: ${email}. Now: ${nowMs}, Expiry: ${expiryMs}`);
    await otpRef.delete();
    throw new HttpsError("deadline-exceeded", "OTP expired. Please request a new one.");
  }

  try {
    const userRecord = await auth.getUserByEmail(email);
    await auth.updateUser(userRecord.uid, { password: newPassword });

    // ✅ DELETE OTP doc only after successful password update
    await otpRef.delete();

    console.log(`[OTP] Password successfully reset for: ${email}`);
    return { success: true };
  } catch (error: any) {
    console.error("[OTP] resetPasswordWithOTP error:", error);
    if (error.code === "auth/user-not-found") {
      throw new HttpsError("not-found", "No user found with this email.");
    }
    throw new HttpsError("internal", error.message || "Failed to update password.");
  }
});

// ================= PUSH NOTIFICATION =================
export const onExpenseCreated = onDocumentCreated(
  "expenses/{expenseId}",
  async (event) => {
    const expense = event.data?.data();
    if (!expense) return;

    const { groupId, title, amount, paidBy, paidByName } = expense;

    const groupSnap = await db.collection("groups").doc(groupId).get();
    if (!groupSnap.exists) return;

    const groupData = groupSnap.data();
    const members: string[] = groupData?.memberIds || [];
    const groupName = groupData?.name || "Group";

    const targets = members.filter((uid) => uid !== paidBy);

    const tokens: string[] = [];

    const users = await Promise.all(
      targets.map((uid) => db.collection("users").doc(uid).get())
    );

    users.forEach((u: any) => {
      const token = u.data()?.fcmToken;
      if (token) tokens.push(token);
    });

    if (!tokens.length) return;

    await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: "New Expense Added",
        body: `${paidByName || "Someone"} added ₹${amount} for "${title}" in ${groupName}`,
      },
      data: {
        type: "EXPENSE",
        groupId,
        expenseId: event.params.expenseId,
      },
      android: {
        priority: "high",
        notification: {
          icon: "notification_icon",
          color: "#0065F2",
        },
      },
    });
  }
);

// ================= AI RECEIPT SCANNER (GEMINI 2.5 FLASH-LITE) =================
const MAX_DAILY_RECEIPT_SCANS = 15;
const ALLOWED_CATEGORIES = [
  "🍕 Food",
  "🚕 Travel",
  "🏠 Rent",
  "🎬 Fun",
  "🛒 Shopping",
  "💊 Health",
  "📦 Other",
];

export const scanReceiptWithAI = onCall(
  {
    secrets: [GEMINI_API_KEY],
    region: "us-central1",
    timeoutSeconds: 60,
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError("unauthenticated", "Please sign in to scan receipts.");
    }

    const { imageBase64, mimeType } = (request.data || {}) as {
      imageBase64?: string;
      mimeType?: string;
    };

    if (!imageBase64 || typeof imageBase64 !== "string") {
      throw new HttpsError("invalid-argument", "Receipt image data is required.");
    }

    if (imageBase64.length > 5_500_000) {
      throw new HttpsError("invalid-argument", "Receipt image is too large. Please try a smaller photo.");
    }

    // Enforce per-user daily scan limit to protect API quota
    const todayKey = new Date().toISOString().slice(0, 10);
    const usageRef = db.collection("users").doc(uid).collection("receiptScans").doc(todayKey);

    const nextCount = await db.runTransaction(async (tx) => {
      const snap = await tx.get(usageRef);
      const currentCount = snap.exists ? Number(snap.data()?.count || 0) : 0;
      if (currentCount >= MAX_DAILY_RECEIPT_SCANS) {
        throw new HttpsError(
          "resource-exhausted",
          `Daily AI scan limit (${MAX_DAILY_RECEIPT_SCANS}/day) reached. Try again tomorrow.`
        );
      }
      const updated = currentCount + 1;
      tx.set(
        usageRef,
        {
          count: updated,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return updated;
    });

    const apiKey = GEMINI_API_KEY.value();
    if (!apiKey) {
      throw new HttpsError("failed-precondition", "GEMINI_API_KEY secret is not configured.");
    }

    const prompt = `Extract receipt/bill details from this image and return ONLY valid JSON with this exact schema:
{
  "title": "Short merchant or bill title (2-4 words)",
  "total": 0.00,
  "date": "YYYY-MM-DD or empty string if unclear",
  "category": "One of: 🍕 Food | 🚕 Travel | 🏠 Rent | 🎬 Fun | 🛒 Shopping | 💊 Health | 📦 Other",
  "notes": "Brief 1-line summary of bill",
  "items": [
    { "name": "Item name", "price": 0.00, "quantity": 1 }
  ],
  "taxAndFees": 0.00,
  "discount": 0.00
}
Rules:
- "price" on each item must be the line total for that item (quantity * unit price).
- Ensure total is a positive number representing the final grand total paid (including taxes/delivery/service charge minus discounts).
- If line items cannot be read clearly, return an empty items array [] and still extract title, total, and category.`;

    const endpoint =
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent";

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: mimeType || "image/jpeg",
                  data: imageBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("[AI Receipt] Gemini API error:", response.status, errText);
      throw new HttpsError("internal", "Failed to analyze receipt with AI.");
    }

    const resultJson: any = await response.json();
    const rawText = resultJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new HttpsError("internal", "AI returned an empty response.");
    }

    let parsed: any;
    try {
      const cleaned = rawText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      parsed = JSON.parse(cleaned);
    } catch (e) {
      console.error("[AI Receipt] JSON parse error:", rawText);
      throw new HttpsError("internal", "Could not parse AI receipt output.");
    }

    const normalizedCategory = ALLOWED_CATEGORIES.includes(parsed.category)
      ? parsed.category
      : "📦 Other";

    const safeItems = Array.isArray(parsed.items)
      ? parsed.items
          .map((it: any) => ({
            name: String(it?.name || "Item").trim(),
            price: Math.max(0, Math.round((Number(it?.price) || 0) * 100) / 100),
            quantity: Math.max(1, Number(it?.quantity) || 1),
          }))
          .filter((it: any) => it.price > 0)
      : [];

    const safeTotal = Math.max(0, Math.round((Number(parsed.total) || 0) * 100) / 100);
    const safeTax = Math.max(0, Math.round((Number(parsed.taxAndFees) || 0) * 100) / 100);
    const safeDiscount = Math.max(0, Math.round((Number(parsed.discount) || 0) * 100) / 100);

    return {
      title: String(parsed.title || "Receipt Expense").trim().slice(0, 60),
      total: safeTotal,
      date: typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : "",
      category: normalizedCategory,
      notes: String(parsed.notes || "").trim().slice(0, 200),
      items: safeItems,
      taxAndFees: safeTax,
      discount: safeDiscount,
      remainingScans: Math.max(0, MAX_DAILY_RECEIPT_SCANS - nextCount),
    };
  }
);
