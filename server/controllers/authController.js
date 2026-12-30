const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const pool = require("../db");
require("dotenv").config();

// Use only the configured signing key.
const JWT_SECRET = process.env.JWT_SECRET;

const crypto = require("node:crypto");
// Generate 6-digit verification code
function generateVerificationCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

// Send verification email
async function sendVerificationEmail(email, code, name, reset = false) {
  try {
    if (!mailReady()) return false;
    // Create transporter for this email (ensures fresh auth)
    const emailTransporter = nodemailer.createTransport({
      service: process.env.EMAIL_SERVICE || "gmail",
      auth: {
        user: process.env.EMAIL_USER.trim(),
        pass: process.env.EMAIL_PASSWORD.trim(),
      },
    });

    const receipt = await emailTransporter.sendMail({
      from: `"منصة تبادل الكتب - جامعة الخليل" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: reset
        ? "استعادة كلمة المرور - HU Book Exchange"
        : "🔐 رمز التحقق - HU Book Exchange",
      text: (reset ? "رمز استعادة كلمة المرور" : "رمز التحقق") + " " + code + " — صالح لمدة 15 دقيقة.",
      html: `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f4f5ef;font-family:Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 8px 32px rgba(102,126,234,.15);">
    
    <!-- Header -->
    <div style="background:linear-gradient(135deg,#126653,#103e38);padding:36px 24px;text-align:center;">
      <div style="font-size:48px;margin-bottom:8px;">📚</div>
      <h1 style="color:#fff;margin:0;font-size:22px;">منصة تبادل الكتب</h1>
      <p style="color:rgba(255,255,255,.8);margin:6px 0 0;font-size:14px;">جامعة الخليل</p>
    </div>

    <!-- Body -->
    <div style="padding:36px 32px;">
      <h2 style="color:#2d3748;margin:0 0 8px;">مرحباً  👋</h2>
      <p style="color:#718096;font-size:15px;line-height:1.6;margin:0 0 28px;">
        ${reset ? "لتغيير كلمة المرور، أدخل الرمز التالي خلال ١٥ دقيقة." : "لإتمام إنشاء الحساب، أدخل الرمز أدناه."}
      </p>

      <!-- OTP Box -->
      <div style="background:#faf8ef;border:2px dashed #126653;border-radius:16px;padding:24px;text-align:center;margin-bottom:28px;">
        <div dir="ltr" style="font-size:32px;font-weight:900;letter-spacing:5px;color:#126653;font-family:monospace;">${code}</div>
        <p style="color:#536560;font-size:13px;margin:10px 0 0;">صالح لمدة <strong>15 دقيقة</strong></p>
      </div>

      <p style="color:#536560;font-size:13px;margin:0;">
        إذا لم تطلب هذا الرمز، يمكنك تجاهل هذا البريد بأمان.
      </p>
    </div>

    <!-- Footer -->
    <div style="background:#faf8ef;padding:16px 32px;text-align:center;border-top:1px solid #e8eeff;">
      <p style="color:#536560;font-size:12px;margin:0;">© منصة تبادل الكتب · جامعة الخليل</p>
    </div>

  </div>
</body>
</html>`,
    });

    return !!receipt.accepted?.length;
  } catch (err) {
    return false;
  }
}

// Register controller
const register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    // Validate inputs
    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ error: "الاسم والبريد وكلمة المرور مطلوبة" });
    }

    // Clean and validate email
    const cleanEmail = email.toLowerCase().trim();
    if (!cleanEmail.endsWith("@students.hebron.edu")) {
      return res.status(400).json({
        error: "يجب استخدام بريد طالب جامعة الخليل (@students.hebron.edu)",
      });
    }

    // Validate password strength
    if (password.length < 6) {
      return res
        .status(400)
        .json({ error: "كلمة المرور يجب أن تكون 6 أحرف على الأقل" });
    }

    // Check if user already exists
    const existingUser = await pool.query(
      "SELECT * FROM users WHERE LOWER(email) = LOWER($1)",
      [cleanEmail],
    );
    if (existingUser.rows[0] && !existingUser.rows[0].is_verified)
      return res
        .status(409)
        .json({
          error: "الحساب غير مفعّل. استخدم استعادة الحساب لإكمال التحقق.",
        });
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: "البريد الإلكتروني مسجل بالفعل" });
    }

    if (!mailReady()) return unavailable(res);
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user
    const result = await pool.query(
      "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name",
      [name, cleanEmail, hashedPassword],
    );

    const userId = result.rows[0].id;

    // Generate and save verification code
    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    // Delete any old codes first (cleanup)
    await pool.query("DELETE FROM verification_codes WHERE user_id = $1", [
      userId,
    ]);

    // Insert new code
    await pool.query(
      "INSERT INTO verification_codes (user_id, code, expires_at) VALUES ($1, $2, $3)",
      [userId, code, expiresAt],
    );

    // Send email
    const emailSent = await sendVerificationEmail(cleanEmail, code, name);
    if (!emailSent) return unavailable(res);

    res.status(201).json({
      message: "تم التسجيل بنجاح. تحقق من بريدك للحصول على رمز التحقق",
      userId,
      email: cleanEmail,
    });
  } catch (err) {
    console.error("Register error:", err);
    res.status(500).json({ error: "Server error" });
  }
};

// Verify email controller
const verify = async (req, res) => {
  try {
    const { userId, code } = req.body;

    // Validate inputs
    if (!userId || !code) {
      return res.status(400).json({ error: "معرّف المستخدم والرمز مطلوبان" });
    }

    // Ensure userId is a number
    const userIdNum = parseInt(userId, 10);
    if (isNaN(userIdNum)) {
      return res.status(400).json({ error: "معرّف مستخدم غير صحيح" });
    }

    // Check verification code
    const result = await pool.query(
      "SELECT * FROM verification_codes WHERE user_id = $1 AND code = $2 AND expires_at > NOW()",
      [userIdNum, code.trim()],
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: "رمز خاطئ أو منتهي الصلاحية" });
    }

    // Mark user as verified
    await pool.query("UPDATE users SET is_verified = TRUE WHERE id = $1", [
      userIdNum,
    ]);

    // Delete used verification code
    await pool.query("DELETE FROM verification_codes WHERE user_id = $1", [
      userIdNum,
    ]);

    console.log(`User verified: ID ${userIdNum}`);
    res.json({ message: "تم التحقق من البريد بنجاح" });
  } catch (err) {
    console.error("Verify error:", err);
    res.status(500).json({ error: "Server error" });
  }
};

// Login controller
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Find user
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    if (result.rows.length === 0) {
      return res.status(400).json({ error: "Invalid email or password" });
    }

    const user = result.rows[0];

    // Check if verified
    if (!user.is_verified) {
      return res.status(400).json({ error: "Email not verified" });
    }

    // Verify password
    const passwordMatch = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatch) {
      return res.status(400).json({ error: "Invalid email or password" });
    }

    // Generate JWT token
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role || "user",
      },
      JWT_SECRET,
      { expiresIn: "7d" },
    );

    res.json({
      message: "Login successful",
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role || "user",
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Server error", detail: err.message });
  }
};

// Resend verification code
const resend = async (req, res) => {
  try {
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: "معرّف المستخدم مطلوب" });
    }

    const userIdNum = parseInt(userId, 10);
    if (isNaN(userIdNum)) {
      return res.status(400).json({ error: "معرّف مستخدم غير صحيح" });
    }

    const user = await pool.query("SELECT * FROM users WHERE id = $1", [
      userIdNum,
    ]);
    if (user.rows.length === 0) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    if (user.rows[0].is_verified) {
      return res.status(400).json({ error: "الحساب محقق مسبقاً" });
    }

    if (!mailReady()) return unavailable(res);
    // Delete old codes
    await pool.query("DELETE FROM verification_codes WHERE user_id = $1", [
      userIdNum,
    ]);

    const code = generateVerificationCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await pool.query(
      "INSERT INTO verification_codes (user_id, code, expires_at) VALUES ($1, $2, $3)",
      [userIdNum, code, expiresAt],
    );

    const emailSent = await sendVerificationEmail(
      user.rows[0].email,
      code,
      user.rows[0].name,
    );
    if (!emailSent) return unavailable(res);

    res.json({ message: "تم إرسال رمز جديد إلى بريدك" });
  } catch (err) {
    console.error("Resend error:", err);
    res.status(500).json({ error: "فشل إعادة الإرسال" });
  }
};

function mailReady() {
  return Boolean(
    process.env.EMAIL_USER &&
    process.env.EMAIL_PASSWORD &&
    !process.env.EMAIL_USER.includes("your_email"),
  );
}
function unavailable(res) {
  return res
    .status(503)
    .json({ error: "تعذّر إرسال الرمز. خدمة البريد غير متاحة مؤقتًا." });
}
function digest(email, code) {
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update("recover:" + email + ":" + code)
    .digest("hex");
}
const requestReset = async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9._+-]+@students\.hebron\.edu$/.test(email))
    return res.status(400).json({ error: "أدخل بريدك الجامعي" });
  if (!mailReady() || !process.env.JWT_SECRET) return unavailable(res);
  try {
    await pool.query(
      "CREATE TABLE IF NOT EXISTS book_recovery (user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, digest text NOT NULL, expires timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0)",
    );
    const code = generateVerificationCode(),
      hash = digest(email, code);
    const insert = await pool.query(
      "INSERT INTO book_recovery (user_id,digest,expires) SELECT id,$2,now()+interval '15 minutes' FROM users WHERE lower(email)=$1 ON CONFLICT(user_id) DO UPDATE SET digest=$2,expires=now()+interval '15 minutes',attempts=0 WHERE book_recovery.expires < now()+interval '14 minutes' RETURNING user_id",
      [email, hash],
    );
    if (
      insert.rowCount &&
      !(await sendVerificationEmail(email, code, "", true))
    ) {
      await pool.query("DELETE FROM book_recovery WHERE digest=$1", [hash]);
      return unavailable(res);
    }
    return res.json({
      message:
        "إذا كان الحساب موجودًا، راجع بريدك. انتظر دقيقة قبل إعادة الطلب.",
    });
  } catch {
    return unavailable(res);
  }
};
const reset = async (req, res) => {
  const email = String(req.body.email || "")
      .trim()
      .toLowerCase(),
    { code, password } = req.body;
  const invalid = () =>
    res.status(400).json({ error: "رمز غير صالح أو منتهي الصلاحية" });
  if (
    typeof password !== "string" ||
    password.length < 10 ||
    Buffer.byteLength(password) > 72
  )
    return res
      .status(400)
      .json({
        error: "اختر كلمة مرور من ١٠ أحرف على الأقل ولا تتجاوز ٧٢ بايت",
      });
  if (!/^\d{6}$/.test(code) || !process.env.JWT_SECRET) return invalid();
  try {
    const hash = digest(email, code);
    const result = await pool.query(
      "UPDATE book_recovery r SET attempts=attempts+1 FROM users u WHERE u.id=r.user_id AND lower(u.email)=$1 AND r.expires>now() AND r.attempts<5 RETURNING r.user_id,r.digest",
      [email],
    );
    if (!result.rowCount || result.rows[0].digest !== hash) return invalid();
    const encrypted = await bcrypt.hash(password, 10);
    const update = await pool.query(
      "WITH consumed AS (DELETE FROM book_recovery WHERE user_id=$1 AND digest=$2 AND expires>now() RETURNING user_id), cleared AS (DELETE FROM verification_codes WHERE user_id IN (SELECT user_id FROM consumed)) UPDATE users SET password_hash=$3,is_verified=true WHERE id IN (SELECT user_id FROM consumed)",
      [result.rows[0].user_id, hash, encrypted],
    );
    if (!update.rowCount) return invalid();
    return res.json({ message: "تم تغيير كلمة المرور" });
  } catch {
    return invalid();
  }
};
module.exports = { register, verify, login, resend, requestReset, reset };
