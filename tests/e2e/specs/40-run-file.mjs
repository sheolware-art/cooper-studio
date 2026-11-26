async function runFile(t, dir, file) {
  return t.page(async ({ dir, file }) => {
    await __t.openFolder(dir);
    await app.openFile(dir + "/" + file);
    const s = await app.runCode();
    await __t.until(() => s && !s.running, 60000);
    await __t.sleep(200);
    const cards = s.pane.querySelectorAll(".term-card");
    const card = cards[cards.length - 1];
    const r = { ok: !!card?.classList.contains("is-ok"), text: card?.textContent || "" };
    await __t.closeAll();
    return r;
  }, { dir, file }, 90000);
}

const cases = [
  { lang: "TypeScript", needs: ["node"], file: "merhaba.ts", src: 'const n: number = 40 + 2;\nconsole.log(`cooper-${n}`);\n' },
  { lang: "C", needs: ["cc"], file: "merhaba.c", src: '#include <stdio.h>\nint main(void) { printf("cooper-%d\\n", 40 + 2); return 0; }\n' },
  { lang: "C++", needs: ["c++"], file: "merhaba.cpp", src: '#include <iostream>\nint main() { std::cout << "cooper-" << 40 + 2 << std::endl; }\n' },
  { lang: "Java", needs: ["java"], file: "Merhaba.java", src: 'public class Merhaba { public static void main(String[] a) { System.out.println("cooper-" + (40 + 2)); } }\n' },
  { lang: "Lua", needs: ["lua"], file: "merhaba.lua", src: 'print("cooper-" .. (40 + 2))\n' },
  { lang: "Shell", needs: ["bash"], file: "merhaba.sh", src: 'echo "cooper-$((40 + 2))"\n' },
  { lang: "Perl", needs: ["perl"], file: "merhaba.pl", src: 'print "cooper-" . (40 + 2) . "\\n";\n' },
  { lang: "Ruby", needs: ["ruby"], file: "merhaba.rb", src: 'puts "cooper-#{40 + 2}"\n' },
  { lang: "PHP", needs: ["php"], file: "merhaba.php", src: '<?php echo "cooper-" . (40 + 2) . "\\n";\n' },
  { lang: "Kotlin", needs: ["kotlinc", "java"], file: "merhaba.kt", src: 'fun main() { println("cooper-${40 + 2}") }\n' },
  { lang: "Dart", needs: ["dart"], file: "merhaba.dart", src: 'void main() { print("cooper-${40 + 2}"); }\n' },
  { lang: "Zig", needs: ["zig"], file: "merhaba.zig", src: 'const std = @import("std");\npub fn main() void { std.debug.print("cooper-{d}\\n", .{40 + 2}); }\n' },
];

export default [
  ...cases.map((c) => ({
    name: c.lang + ": Run prints the program's output",
    needs: c.needs,
    async run(t) {
      const dir = t.dir(c.lang.replace(/\+/g, "p"), { [c.file]: c.src });
      const r = await runFile(t, dir, c.file);
      t.ok(r.ok && r.text.includes("cooper-42"), JSON.stringify(r));
    },
  })),
  {
    name: "C: a compile error stops before running and leaves no binary in the project",
    needs: ["cc"],
    async run(t) {
      const dir = t.dir("c-error", { "bozuk.c": "int main(void) { return x; }\n" });
      const r = await runFile(t, dir, "bozuk.c");
      t.eq(r.ok, false);
      t.ok(!t.exists(dir + "/bozuk") && !t.exists(dir + "/a.out"), "binary written into the project");
    },
  },
  {
    name: "an unknown file type shows a message instead of running",
    async run(t) {
      const dir = t.dir("unknown", { "notlar.xyz": "x" });
      const r = await t.page(async (dir) => {
        await __t.openFolder(dir);
        await app.openFile(dir + "/notlar.xyz");
        const s = await app.runCode();
        await __t.closeAll();
        return s == null;
      }, dir, 30000);
      t.eq(r, true);
    },
  },
];
