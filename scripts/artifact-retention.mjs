#!/usr/bin/env node
// Keeps immutable, content-addressed local copies of research artifacts that
// must survive cleanup of their generated working paths.

import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import assert from "node:assert/strict";

const MANIFEST_SCHEMA_VERSION = 1;
const RETENTION_ROOT = "retained-artifacts";
const MANIFEST_DIR = `${RETENTION_ROOT}/manifests`;
const OBJECT_DIR = `${RETENTION_ROOT}/objects/sha256`;

function parseArgs(args) {
  const parsed = {
    command: args[0] || "",
    root: process.cwd(),
    id: "",
    reason: "",
    files: [],
    all: false,
    overwrite: false,
    selfTest: false
  };
  if (args[0] === "--self-test") {
    parsed.selfTest = true;
    return parsed;
  }
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--id") {
      parsed.id = requireValue(args, ++index, arg);
    } else if (arg === "--reason") {
      parsed.reason = requireValue(args, ++index, arg);
    } else if (arg === "--file") {
      parsed.files.push(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = resolve(requireValue(args, ++index, arg));
    } else if (arg === "--all") {
      parsed.all = true;
    } else if (arg === "--overwrite") {
      parsed.overwrite = true;
    } else if (arg === "--self-test") {
      parsed.selfTest = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown artifact retention option: ${arg}`);
    }
  }
  if (parsed.selfTest) {
    return parsed;
  }
  if (!new Set(["retain", "verify", "restore", "list"]).has(parsed.command)) {
    throw new Error("command must be retain, verify, restore, or list");
  }
  if (parsed.command === "retain") {
    if (!parsed.id || !parsed.reason || parsed.files.length === 0) {
      throw new Error("retain requires --id, --reason, and at least one --file");
    }
  } else if (parsed.command !== "list" && !parsed.id && !parsed.all) {
    throw new Error(`${parsed.command} requires --id or --all`);
  }
  if (parsed.id && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(parsed.id)) {
    throw new Error("--id must use 1-120 letters, numbers, dots, underscores, or hyphens");
  }
  return parsed;
}

function requireValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function printHelp() {
  console.log(`Usage:
  node scripts/artifact-retention.mjs retain --id ID --reason TEXT --file PATH [--file PATH ...]
  node scripts/artifact-retention.mjs verify (--id ID | --all)
  node scripts/artifact-retention.mjs restore (--id ID | --all) [--overwrite]
  node scripts/artifact-retention.mjs list

Commands:
  retain    Copy files into content-addressed retained storage and write a manifest
  verify    Verify retained object checksums; missing working copies are reported
  restore   Restore missing working copies from retained objects
  list      List retention manifests

Options:
  --root DIR     Repository root, default current directory
  --self-test    Run an isolated retain/verify/restore test
`);
}

function portablePath(path) {
  return path.replaceAll("\\", "/");
}

function pathInsideRoot(root, path) {
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`path must be a file inside repository root: ${path}`);
  }
  return { absolute, relative: portablePath(rel) };
}

function manifestPath(root, id) {
  return resolve(root, MANIFEST_DIR, `${id}.json`);
}

function objectPath(root, sha256) {
  return resolve(root, OBJECT_DIR, sha256.slice(0, 2), sha256);
}

async function fileExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function hashFile(path) {
  const hash = createHash("sha256");
  await new Promise((resolvePromise, rejectPromise) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectPromise);
    stream.on("end", resolvePromise);
  });
  return hash.digest("hex");
}

async function readManifest(root, id) {
  const path = manifestPath(root, id);
  const manifest = JSON.parse(await readFile(path, "utf8"));
  if (manifest.schema_version !== MANIFEST_SCHEMA_VERSION || manifest.retention_id !== id) {
    throw new Error(`invalid retention manifest ${portablePath(relative(root, path))}`);
  }
  return manifest;
}

async function manifestIds(root, options) {
  if (options.id) {
    return [options.id];
  }
  const dir = resolve(root, MANIFEST_DIR);
  if (!(await fileExists(dir))) {
    return [];
  }
  return (await readdir(dir))
    .filter((name) => name.endsWith(".json"))
    .map((name) => basename(name, ".json"))
    .sort();
}

async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function ensureRetainedObject(root, source, sha256, size) {
  const destination = objectPath(root, sha256);
  if (await fileExists(destination)) {
    const existing = await stat(destination);
    if (existing.size !== size || (await hashFile(destination)) !== sha256) {
      throw new Error(`retained object is corrupt: ${portablePath(relative(root, destination))}`);
    }
    return destination;
  }
  await mkdir(dirname(destination), { recursive: true });
  const temporary = resolve(root, RETENTION_ROOT, ".tmp", `${randomUUID()}.copying`);
  await mkdir(dirname(temporary), { recursive: true });
  await copyFile(source, temporary);
  if ((await hashFile(temporary)) !== sha256) {
    await unlink(temporary);
    throw new Error(`checksum changed while retaining ${portablePath(relative(root, source))}`);
  }
  try {
    await copyFile(temporary, destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error?.code !== "EEXIST" || (await hashFile(destination)) !== sha256) {
      throw error;
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return destination;
}

async function retain(options) {
  const root = resolve(options.root);
  const path = manifestPath(root, options.id);
  const existing = (await fileExists(path)) ? await readManifest(root, options.id) : null;
  if (existing && existing.reason !== options.reason) {
    throw new Error(`retention ${options.id} already exists with a different reason`);
  }
  const entries = new Map((existing?.files ?? []).map((entry) => [entry.original_path, entry]));
  for (const sourcePath of options.files) {
    const source = pathInsideRoot(root, sourcePath);
    const sourceStat = await stat(source.absolute);
    if (!sourceStat.isFile()) {
      throw new Error(`only regular files can be retained: ${source.relative}`);
    }
    const sha256 = await hashFile(source.absolute);
    const previous = entries.get(source.relative);
    if (previous && previous.sha256 !== sha256) {
      throw new Error(
        `${source.relative} changed after retention ${options.id}; create a new retention id`
      );
    }
    const retained = await ensureRetainedObject(root, source.absolute, sha256, sourceStat.size);
    entries.set(source.relative, {
      original_path: source.relative,
      retained_object: portablePath(relative(root, retained)),
      sha256,
      size_bytes: sourceStat.size
    });
  }
  const now = new Date().toISOString();
  const manifest = {
    schema_version: MANIFEST_SCHEMA_VERSION,
    retention_id: options.id,
    reason: options.reason,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    storage: "local_content_addressed_copy",
    files: [...entries.values()].sort((left, right) =>
      left.original_path.localeCompare(right.original_path)
    )
  };
  await writeJsonAtomic(path, manifest);
  return { retention_id: options.id, files: manifest.files.length, manifest: portablePath(relative(root, path)) };
}

async function verify(options) {
  const root = resolve(options.root);
  const ids = await manifestIds(root, options);
  let files = 0;
  let missingObjects = 0;
  let corruptObjects = 0;
  let missingOriginals = 0;
  let changedOriginals = 0;
  for (const id of ids) {
    const manifest = await readManifest(root, id);
    for (const entry of manifest.files) {
      files += 1;
      const retained = pathInsideRoot(root, entry.retained_object).absolute;
      if (!(await fileExists(retained))) {
        missingObjects += 1;
        continue;
      }
      const retainedStat = await stat(retained);
      if (retainedStat.size !== entry.size_bytes || (await hashFile(retained)) !== entry.sha256) {
        corruptObjects += 1;
      }
      const original = pathInsideRoot(root, entry.original_path).absolute;
      if (!(await fileExists(original))) {
        missingOriginals += 1;
      } else if ((await hashFile(original)) !== entry.sha256) {
        changedOriginals += 1;
      }
    }
  }
  const result = {
    manifests: ids.length,
    files,
    retained_objects_ok: files - missingObjects - corruptObjects,
    missing_retained_objects: missingObjects,
    corrupt_retained_objects: corruptObjects,
    missing_working_copies: missingOriginals,
    changed_working_copies: changedOriginals
  };
  if (missingObjects > 0 || corruptObjects > 0) {
    throw new Error(`retained object verification failed: ${JSON.stringify(result)}`);
  }
  return result;
}

async function restore(options) {
  const root = resolve(options.root);
  const ids = await manifestIds(root, options);
  let restored = 0;
  let alreadyPresent = 0;
  for (const id of ids) {
    const manifest = await readManifest(root, id);
    for (const entry of manifest.files) {
      const retained = pathInsideRoot(root, entry.retained_object).absolute;
      if (!(await fileExists(retained)) || (await hashFile(retained)) !== entry.sha256) {
        throw new Error(`cannot restore corrupt or missing object for ${entry.original_path}`);
      }
      const original = pathInsideRoot(root, entry.original_path).absolute;
      if (await fileExists(original)) {
        if ((await hashFile(original)) === entry.sha256) {
          alreadyPresent += 1;
          continue;
        }
        if (!options.overwrite) {
          throw new Error(`${entry.original_path} exists with different content; use --overwrite explicitly`);
        }
      }
      await mkdir(dirname(original), { recursive: true });
      await copyFile(retained, original);
      if ((await hashFile(original)) !== entry.sha256) {
        throw new Error(`restored checksum mismatch for ${entry.original_path}`);
      }
      restored += 1;
    }
  }
  return { manifests: ids.length, restored, already_present: alreadyPresent };
}

async function list(options) {
  const root = resolve(options.root);
  const ids = await manifestIds(root, { ...options, id: "" });
  const manifests = [];
  for (const id of ids) {
    const manifest = await readManifest(root, id);
    manifests.push({
      retention_id: id,
      reason: manifest.reason,
      files: manifest.files.length,
      updated_at: manifest.updated_at
    });
  }
  return { manifests };
}

async function runSelfTest() {
  const root = await mkdtemp(join(tmpdir(), "fc-artifact-retention-"));
  try {
    const source = resolve(root, "artifacts/research/example.txt");
    await mkdir(dirname(source), { recursive: true });
    await writeFile(source, "immutable research evidence\n", "utf8");
    const base = {
      root,
      id: "self-test",
      reason: "exercise retain verify and restore",
      files: ["artifacts/research/example.txt"],
      all: false,
      overwrite: false
    };
    const retained = await retain(base);
    assert.equal(retained.files, 1);
    await unlink(source);
    const verified = await verify(base);
    assert.equal(verified.missing_working_copies, 1);
    const restored = await restore(base);
    assert.equal(restored.restored, 1);
    assert.equal(await readFile(source, "utf8"), "immutable research evidence\n");
    console.log("Artifact retention self-test passed.");
  } finally {
    const expectedPrefix = resolve(tmpdir(), "fc-artifact-retention-");
    if (!root.startsWith(expectedPrefix) || root === resolve(tmpdir())) {
      throw new Error(`refusing to remove unexpected self-test path ${root}`);
    }
    await rm(root, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.selfTest) {
    await runSelfTest();
    return;
  }
  const result =
    options.command === "retain"
      ? await retain(options)
      : options.command === "verify"
        ? await verify(options)
        : options.command === "restore"
          ? await restore(options)
          : await list(options);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(`Artifact retention failed: ${error?.message ?? error}`);
  process.exit(1);
});
