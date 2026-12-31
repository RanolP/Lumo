import { mkdtemp, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

const zigAvailable = async (): Promise<boolean> => {
  try {
    await executeFile("mise", ["-C", path.resolve(root, ".."), "exec", "--", "zig", "version"]);
    return true;
  } catch {
    return false;
  }
};
const zig = await zigAvailable();

// Each assert_eq holds what Rust's std::path gives for the same text, but where a comment says how std.fs differs.
const program = String.raw`import core
import std.fs
import std.os
import std.test

fn p(s: String): fs.Path = s.into()
fn step(c: fs.Component): String = match c {
  fs.Component.prefix(x) => "<" + x.escape() + ">",
  fs.Component.root => "root",
  fs.Component.current => "here",
  fs.Component.parent => "up",
  fs.Component.name(n) => n.escape(),
}
fn list(v: Vec[fs.Component], at: usize): String =
  if at == v.len() { "" } else { (if at == 0 { "" } else { " " }) + step(v[at]) + list(v, at + 1) }
fn steps{fs.Paths}(s: String): String = list(p(s).components(), 0)
fn rest{fs.Paths}(s: String, base: String): String = match p(s).strip_prefix(base) { Option.some(r) => "'" + r.escape() + "'", Option.none => "none" }
fn extension{fs.Paths}(s: String): String = match p(s).extension() { Option.some(e) => "'" + e.escape() + "'", Option.none => "none" }
fn split{fs.Paths}(s: String): String = match p(s).split() { Option.some(e) => "'" + e.0.escape() + "' " + e.1.escape(), Option.none => "none" }
fn join{fs.Paths}(s: String, next: String): String = p(s).join(next).escape()
fn child{fs.Paths}(s: String, name: String): String = {
  let made: Option[fs.Path] = { with Raise[fs.NotAName] = Option.capture(); p(s).child(name) };
  match made { Option.some(c) => c.escape(), Option.none => "none" }
}

#[test] fn posix_components{test.Test}() = {
  with fs.Paths = fs.posix();
  test.assert_eq(steps("/usr//lib/./x/"), "root usr lib x");
  test.assert_eq(steps("./a/../b"), "here a up b");
  test.assert_eq(steps("//a"), "root a");
  test.assert_eq(steps(""), "");
  test.assert_eq(steps("C:\\a"), "C:\\a");
  test.assert(p("a//b").components() == p("a/b/").components(), "the same steps");
  test.assert(p("a//b") != p("a/b/"), "== compares the text");
  test.assert(p("a/../b").components() != p("b").components(), ".. stays");
  test.assert(p("./a").components() != p("a").components(), "a leading . stays");
}
#[test] fn posix_starts_with{test.Test}() = {
  with fs.Paths = fs.posix();
  test.assert(p("/usr/lib").starts_with("/usr/"), "whole steps");
  test.assert(!p("/usrlib").starts_with("/usr"), "not part of a name");
  test.assert(!p("/usr").starts_with("/usr/lib"), "the base is longer");
  test.assert(!p("usr").starts_with("/"), "no root");
  test.assert(p("a").starts_with(""), "no steps");
}
#[test] fn posix_strip_prefix{test.Test}() = {
  with fs.Paths = fs.posix();
  test.assert_eq(rest("/usr//lib//x", "/usr"), "'lib//x'");
  test.assert_eq(rest("a/./b", "a"), "'b'");
  test.assert_eq(rest("a", "a/"), "''");
  test.assert_eq(rest("//a", "/"), "'a'");
  test.assert_eq(rest("ab", "a"), "none");
  // Rust drops the separator at the end, with which a link is the folder it leads to.
  test.assert_eq(rest("a/link/", "a"), "'link/'");
}
#[test] fn posix_extension{test.Test}() = {
  with fs.Paths = fs.posix();
  test.assert_eq(extension("d.d/a.tar.gz/"), "'gz'");
  test.assert_eq(extension("a."), "''");
  test.assert_eq(extension(".bashrc"), "none");
  test.assert_eq(extension(".a.b"), "'b'");
  test.assert_eq(extension("a.b/.."), "none");
  test.assert_eq(extension("a.b/c"), "none");
  let bytes = "a.".into_bytes(); bytes.push(255);
  let name: fs.Path = os.OsString.from_bytes(bytes).into();
  test.assert_eq(match name.extension() { Option.some(e) => e.escape(), Option.none => "none" }, "$'\\377'");
}
#[test] fn posix_join_split_child{test.Test}() = {
  with fs.Paths = fs.posix();
  test.assert_eq(join("a", "b"), "a/b");
  test.assert_eq(join("a/", "b/"), "a/b/");
  test.assert_eq(join("a", "/b"), "/b");
  test.assert_eq(split("/a//b/"), "'/a' b");
  test.assert_eq(split("a"), "'' a");
  test.assert_eq(split("/"), "none");
  test.assert_eq(split("a/.."), "none");
  // Rust gives '/' for the root of '//a'.
  test.assert_eq(split("//a"), "'//' a");
  test.assert_eq(child("a", "b"), "a/b");
  test.assert_eq(child("a", "b."), "a/b.");
  test.assert_eq(child("a", "..") + child("a", ".") + child("a", "") + child("a", "/b") + child("a", "b/c") + child("a", "b\0"), "nonenonenonenonenonenone");
  test.assert(p("/a").is_absolute() && !p("a").is_absolute(), "absolute");
}

#[test] fn windows_components{test.Test}() = {
  with fs.Paths = fs.windows();
  test.assert_eq(steps("C:/a\\b"), "<C:> root a b");
  test.assert_eq(steps("C:a"), "<C:> a");
  test.assert_eq(steps("\\a"), "root a");
  test.assert_eq(steps("\\\\s\\sh"), "<\\\\s\\sh> root");
  test.assert_eq(steps("//s/sh/a"), "<//s/sh> root a");
  test.assert_eq(steps("\\\\s"), "root s");
  test.assert_eq(steps("\\\\.\\COM1"), "<\\\\.\\COM1> root");
  test.assert_eq(steps("\\\\?\\C:\\a/.\\."), "<\\\\?\\C:> root a/. here");
  test.assert_eq(steps("\\\\?\\UNC\\s\\sh\\a"), "<\\\\?\\UNC\\s\\sh> root a");
  test.assert(p("c:\\a").components() == p("C:/a").components(), "a drive has no case");
  test.assert(p("C:\\A").components() != p("C:\\a").components(), "a name has, for the text");
  test.assert(p("\\\\?\\C:\\a").components() != p("C:\\a").components(), "text that is not read is another path");
}
#[test] fn windows_strip_prefix{test.Test}() = {
  with fs.Paths = fs.windows();
  test.assert_eq(rest("C:\\a\\b", "c:/a"), "'b'");
  test.assert_eq(rest("C:\\a", "C:"), "'\\a'");
  test.assert_eq(rest("\\\\s\\sh\\a", "\\\\s\\sh"), "'a'");
  // Rust gives 'C:x', which is a file on the drive C:, and '\\s\h', which is a share.
  test.assert_eq(rest("a\\C:x", "a"), "'.\\C:x'");
  test.assert_eq(rest("C:\\\\s\\h", "C:"), "'\\s\\h'");
}
#[test] fn windows_join_split_child{test.Test}() = {
  with fs.Paths = fs.windows();
  test.assert_eq(join("C:", "a"), "C:a");
  test.assert_eq(join("C:\\a", "b"), "C:\\a\\b");
  test.assert_eq(join("C:\\a", "\\b"), "C:\\b");
  test.assert_eq(join("C:\\a", "D:b"), "D:b");
  // Rust gives 'C:b', which leaves the folder it was joined to.
  test.assert_eq(join("C:\\a", "c:b"), "C:\\a\\b");
  test.assert_eq(join("\\\\?\\C:\\a", "../b/./c"), "\\\\?\\C:\\b\\c");
  test.assert_eq(join("\\\\?\\C:\\a", "/b"), "\\\\?\\C:\\b");
  test.assert_eq(split("C:\\a"), "'C:\\' a");
  test.assert_eq(split("\\\\s\\sh"), "none");
  test.assert_eq(child("C:\\a", "b"), "C:\\a\\b");
  test.assert_eq(child("a", "b:c") + child("a", "b\\c") + child("a", "D:") + child("a", "b.") + child("a", "...") + child("a", "b "), "nonenonenonenonenonenone");
  test.assert_eq(child("\\\\?\\C:\\a", "b."), "\\\\?\\C:\\a\\b.");
  test.assert(p("C:\\a").is_absolute() && p("\\\\s\\sh").is_absolute() && !p("\\a").is_absolute() && !p("C:a").is_absolute(), "absolute");
}
`;

await Promise.all((["ts", "c"] as const).map(async (target) => {
  await test(`a Path is read by the rules of either platform on ${target}`, { skip: target === "c" && !zig ? "zig is unavailable through mise" : false }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), `lumo-path-${target}-`));
    const file = path.join(directory, "paths.lumo");
    await writeFile(file, program);
    const { stdout, stderr } = await executeFile(process.execPath, ["src/cli.ts", "test", "--target", target, file], { cwd: root, env: { ...process.env, LUMO_CHECK: target === "c" ? "1" : undefined } });
    assert.match(stdout, /^8 passed, 0 failed, 0 skipped$/mu, stdout);
    if (target === "c") {assert.match(stderr, /^lumo: 0 live objects\n$/u);}
  });
}));
