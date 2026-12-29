import { spawn } from "node:child_process";

const [name, value] = process.argv.slice(2);
const sleep = () => setTimeout(() => {}, 10000);
function helper(action, stdio = "ignore") {
  return spawn(process.execPath, [process.argv[1], action], { stdio });
}

switch (name) {
  case "item": process.stdout.write("item-" + value); break;
  case "large": process.stdout.write("x".repeat(8192)); break;
  case "echo":
    process.stdin.once("data", data => {
      process.stdout.write("echo:" + data.toString().trim() + "\n");
      process.stdin.destroy();
    });
    break;
  case "eof": {
    let size = 0;
    for await (const chunk of process.stdin) size += chunk.length;
    process.stdout.write("eof:" + size);
    process.stderr.write("e".repeat(300 * 1024) + "TAIL");
    break;
  }
  case "environment":
    process.exitCode = value && process.env.LANG !== value ? 2 : Number(Object.hasOwn(process.env, "ORBIT_SYNTHETIC_PARENT_ONLY"));
    break;
  case "--version": process.stdout.write("1.12.0\n"); break;
  case "inspect": process.stdout.write(JSON.stringify({ args: process.argv.slice(3), env: Object.keys(process.env) })); break;
  case "pipe": process.stdin.pipe(process.stdout); break;
  case "split": {
    const words = Buffer.from("错误：没有登录");
    process.stderr.write(words.subarray(0, 4));
    setTimeout(() => process.stderr.write(words.subarray(4)), 60);
    break;
  }
  case "exit": break;
  case "leave": helper("hold", ["ignore", "inherit", "ignore"]).unref(); break;
  case "fast": {
    const child = helper("hold");
    child.unref();
    process.stdout.write(String(child.pid));
    break;
  }
  case "hold": sleep(); break;
  case "session": {
    const own = spawn(process.execPath, [process.argv[1], "hold"], { detached: true, stdio: "ignore" });
    own.unref();
    process.stdout.write(String(own.pid));
    sleep();
    break;
  }
  case "branch":
    process.stdout.write([process.ppid, process.pid, helper("hold").pid].join(",") + "\n");
    sleep();
    break;
  case "tree": helper("branch", ["ignore", "inherit", "ignore"]); sleep(); break;
  case "ready": process.stdout.write("ready"); sleep(); break;
  case "stubborn":
    process.on("SIGTERM", () => {});
    process.stdout.write(String(process.pid));
    sleep();
    break;
  default: throw new Error("Unknown program fixture: " + name);
}
