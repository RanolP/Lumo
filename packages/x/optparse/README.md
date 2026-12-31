# x.optparse

Command line options read into the types that hold them. A struct is all of its fields, an enum is one of its variants,
and a field's type says how often its option may be given.

```lumo
struct Cat { number: Bool, files: Vec[fs.Path] }

fn main{cli.Args, fs.Fs}(): i32 = {
  let given: Result[Cat, optparse.Stop] = { with Raise[optparse.Stop] = Result.capture(); let c: Cat = optparse.from_args(); c };
  match given {
    Result.ok(c) => run(c),
    Result.err(optparse.Stop.ask(name, help)) => { io.println(if name == "--version" { "cat 0.1.0" } else { help }); 0 },
    Result.err(stop) => stop.tell("cat"),   // to standard error, and exit code 2
  }
}
```

`#[derive(optparse.Parse)]` will write the impl from the struct once Lumo has derive and attributes. Until then a program
writes it:

```lumo
struct CatKeys { number: optparse.Key[Bool], files: optparse.Key[Vec[fs.Path]] }
impl Cat: optparse.Parse {
  type Keys = CatKeys;
  fn! declare(_of: optparse.Of[Cat], mut s: optparse.Spec): CatKeys = {
    s.about("Writes files to standard output.");
    s.ask(Vec#{"-V", "--version"}, "show the version");
    CatKeys { number: s.option(Vec#{"-n", "--number"}, "number the lines"), files: s.positional("FILE", "what to write") }
  };
  fn! build(k: CatKeys, g: optparse.Given): Cat = Cat { number: g.get(k.number), files: g.get(k.files) };
}
```

A key ties a field's declaration to its value: `CatKeys` cannot be made without declaring every field, and `g.get` gives a
value of the key's type. `examples/cat` is the whole program. `tests/src` has larger ones, the options of jq among them.

## How the words are cut

1. `-`, the empty word and a word without a dash in front are positional. The first `--` ends the options. Anything else is
   `--name`, or one-letter names in a row, as in `-abc`.
2. An option takes as many words as its type says. What is written onto it is the first: after the `=` of `--name=…`, or
   right after the letter in `-x…`. The rest are the next words, whatever they look like, so any text can be a value: after
   `-L`, the word `-r` is the value of `-L`.
3. What was cut stays in order, and each field counts its own.
4. Positionals fill from the left, and each leaves the ones after it the words they must have, so `SRC... DST` leaves the
   last word to `DST`. A command's name hands it every word after it. With `rest`, the first positional word ends the options.
5. Mistakes are told all at once, by kind: how the words are cut, then how many of each there are, then their values, these
   in the order of declaration. `--help` and what `ask` declares win over any mistake.

A shortened name (`--raw` for `--raw-output`) is a mistake, because a later option could make it mean something else.

| Field | How often | Reads |
|---|---|---|
| `T` | once | a `Value`: `String`, `os.OsString`, `fs.Path`, an integer, or your own |
| `Bool` | at most once | whether it is given |
| `Option[T]` | at most once | |
| `Vec[T]` | any number | all, in order. `Vec[()]` counts an option without words |
| `Last[T]` | any number | the last |
| `Option[Glued[T]]` | at most once | `--color` or `--color=never`, and never the word after it |
| `S` | | a struct with `Parse`: its fields, as if they stood here |
| `E`, `Option[E]`, `Vec[E]` | as above | an enum with `Choice`: one option, positional or command a variant |

A `String` must be UTF-8 and is a mistake otherwise. A `fs.Path` and an `os.OsString` take any word the system can give.

`problems(describe(of))` lists the mistakes in a declaration, such as two options with one name. `parse` raises them as
`Stop.broken` whatever the words are, so any run of the program shows them. `complete` gives the words that can come next, for
a shell's completion.
