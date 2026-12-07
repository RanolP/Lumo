import Lumo.Soundness.UnifiedRename

set_option linter.unusedSimpArgs false

/-! Renaming by the identity leaves terms unchanged. -/
namespace Lumo.Soundness.Unified

theorem upRen_id' (n : Nat) : upRen n (fun i => i) = fun i => i := by
  funext i; simp only [upRen, Core.upRen]; split <;> omega

mutual
theorem Val.rename_id : ∀ x : Val, Val.rename (fun i => i) (fun i => i) x = x
  | .var i => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | .tag t => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | .tuple vs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Vals.rename_id vs]
  | .thunk b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b]
  | .roll x t w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .unroll w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .cap k n t => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
theorem Vals.rename_id : ∀ x : List Val, Vals.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | w :: ws => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w, Vals.rename_id ws]
theorem Comp.rename_id : ∀ x : Comp, Comp.rename (fun i => i) (fun i => i) x = x
  | .var i => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | .ret w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .letE c b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id c, Comp.rename_id b]
  | .force w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .fn es ts rs b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b]
  | .app f ws ds => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id f, Vals.rename_id ws, Comps.rename_id ds]
  | .global n gs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Vals.rename_id gs]
  | .bundle fs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Fields.rename_id fs]
  | .bundleApp b t => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b]
  | .matchE w bs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w, Cases.rename_id bs]
  | .dup w b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w, Comp.rename_id b]
  | .drop w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .handler r cs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Clauses.rename_id cs]
  | .withE bs b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Bindings.rename_id bs, Comp.rename_id b]
  | .perform w op ws => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w, Vals.rename_id ws]
  | .abort w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .abortAt k w => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Val.rename_id w]
  | .frame k ns cs b => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Clauses.rename_id cs, Comp.rename_id b]
theorem Comps.rename_id : ∀ x : List Comp, Comps.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | b :: bs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b, Comps.rename_id bs]
theorem Fields.rename_id : ∀ x : List (String × Comp), Fields.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | (t, b) :: fs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b, Fields.rename_id fs]
theorem Cases.rename_id : ∀ x : List (Pat × Comp), Cases.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | (p, b) :: bs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b, Cases.rename_id bs]
theorem Clauses.rename_id : ∀ x : List Clause, Clauses.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | .mk n op ts b :: cs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b, Clauses.rename_id cs]
theorem Bindings.rename_id : ∀ x : List Binding, Bindings.rename (fun i => i) (fun i => i) x = x
  | [] => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id']
  | .mk ns b :: bs => by simp only [Val.rename, Vals.rename, Comp.rename, Comps.rename, Fields.rename, Cases.rename, Clauses.rename, Bindings.rename, upRen_id', Comp.rename_id b, Bindings.rename_id bs]
end

end Lumo.Soundness.Unified
