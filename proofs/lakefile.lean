import Lake
open Lake DSL

package proofs

@[default_target]
lean_lib Lumo

@[default_target]
lean_exe lumo_lower where
  root := `Main
