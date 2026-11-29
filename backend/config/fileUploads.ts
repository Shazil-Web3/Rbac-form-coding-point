// File uploads: where files are stored on disk and the multer instance routes use for direct binary uploads.
import fs from "fs";
import path from "path";
import multer from "multer";
import { v4 as uuidv4 } from "uuid";

// The backend root is the folder above config/. When running the compiled build (backend/dist/config) that is
// backend/dist, so step up once more: uploads must always be the same backend/uploads folder, never dist/uploads.
const configParent = path.resolve(__dirname, "..");
const backendRoot = path.basename(configParent) === "dist" ? path.resolve(configParent, "..") : configParent;

/** Folder (backend/uploads) where uploaded files are written. Created on first start. */
export const uploadsDir = path.join(backendRoot, "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  console.log("📁 Created uploads directory at:", uploadsDir);
}

// Files are stored as "<uuid>-<safe original name>" so names never collide and cannot contain path tricks.
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const uniqueId = uuidv4();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, "_");
    cb(null, `${uniqueId}-${safeName}`);
  },
});

// Banned executable & script extensions for defense-in-depth upload security
const BANNED_EXTENSIONS = new Set([
  ".exe", ".bat", ".cmd", ".com", ".scr", ".msi", ".sh", ".bash", ".ps1",
  ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".pif", ".hta", ".cpl",
  ".jar", ".bin", ".dll", ".so", ".dylib", ".command", ".app",
]);

const fileFilter: multer.Options["fileFilter"] = (_req, file, cb) => {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (BANNED_EXTENSIONS.has(ext)) {
    const err: Error & { status?: number } = new Error(`File type ${ext} is not allowed for security reasons.`);
    err.status = 400;
    return cb(err);
  }
  cb(null, true);
};

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
});
