import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(extDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const version = manifest.version;
if (!version || typeof version !== "string") {
  throw new Error("manifest.json is missing a valid 'version' field.");
}

const releaseDir = path.join(extDir, "release");
const stageDir = path.join(releaseDir, ".stage");
const zipPath = path.join(releaseDir, `flero-host-control-v${version}.zip`);

const ROOT_ASSET_RE = /\.(html|css|png|svg)$/i;
const OPTIONAL_DIRS = ["icons", "assets"];

const copyDist = (src, dest) => {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (entry) => !entry.endsWith(".map"),
  });
};

fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
fs.rmSync(zipPath, { force: true });

try {
  fs.copyFileSync(manifestPath, path.join(stageDir, "manifest.json"));

  const distDir = path.join(extDir, "dist");
  if (fs.existsSync(distDir)) {
    copyDist(distDir, path.join(stageDir, "dist"));
  }

  for (const entry of fs.readdirSync(extDir, { withFileTypes: true })) {
    if (entry.isFile() && ROOT_ASSET_RE.test(entry.name)) {
      fs.copyFileSync(path.join(extDir, entry.name), path.join(stageDir, entry.name));
    }
  }

  for (const dir of OPTIONAL_DIRS) {
    const src = path.join(extDir, dir);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(stageDir, dir), { recursive: true });
    }
  }

  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${zipPath}' -Force`,
      ],
      { stdio: "inherit" },
    );
  } else {
    execFileSync("zip", ["-rq", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
  }

  const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
  console.log(`Packaged ${zipPath} (${sizeKb} KB)`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
