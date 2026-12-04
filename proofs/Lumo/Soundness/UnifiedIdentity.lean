import Lumo.Soundness.UnifiedRename

set_option linter.unusedSimpArgs false

/-! The identity scope substitution leaves terms unchanged. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem upScopeSubst_idScope : upScopeSubst idScope = idScope := by
  funext k; cases k <;> simp [upScopeSubst, idScope, Scope.shift, Resource.shift]

mutual
theorem Val.scopeSubst_id : ∀ x : Val, Val.scopeSubst idScope x = x
  | .var i => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | .tag t => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | .tuple vs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Vals.scopeSubst_id vs]
  | .thunk b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b]
  | .roll w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .unroll w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .cap k n t => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
theorem Vals.scopeSubst_id : ∀ x : List Val, Vals.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | w :: ws => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w, Vals.scopeSubst_id ws]
theorem Comp.scopeSubst_id : ∀ x : Comp, Comp.scopeSubst idScope x = x
  | .var i => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | .ret w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .letE c b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id c, Comp.scopeSubst_id b]
  | .force w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .fn es ts rs b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b]
  | .app f ws ds => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id f, Vals.scopeSubst_id ws, Comps.scopeSubst_id ds]
  | .global n gs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Vals.scopeSubst_id gs]
  | .bundle fs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Fields.scopeSubst_id fs]
  | .bundleApp b t => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b]
  | .matchE w bs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w, Cases.scopeSubst_id bs]
  | .dup w b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w, Comp.scopeSubst_id b]
  | .drop w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .handler r cs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Clauses.scopeSubst_id cs]
  | .withE bs b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Bindings.scopeSubst_id bs, Comp.scopeSubst_id b]
  | .perform w op ws => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w, Vals.scopeSubst_id ws]
  | .abort w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .abortAt k w => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Val.scopeSubst_id w]
  | .frame k ns cs b => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Clauses.scopeSubst_id cs, Comp.scopeSubst_id b]
theorem Comps.scopeSubst_id : ∀ x : List Comp, Comps.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | b :: bs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b, Comps.scopeSubst_id bs]
theorem Fields.scopeSubst_id : ∀ x : List (String × Comp), Fields.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | (t, b) :: fs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b, Fields.scopeSubst_id fs]
theorem Cases.scopeSubst_id : ∀ x : List (Pat × Comp), Cases.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | (p, b) :: bs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b, Cases.scopeSubst_id bs]
theorem Clauses.scopeSubst_id : ∀ x : List Clause, Clauses.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | .mk n op ts b :: cs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b, Clauses.scopeSubst_id cs]
theorem Bindings.scopeSubst_id : ∀ x : List Binding, Bindings.scopeSubst idScope x = x
  | [] => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope]
  | .mk ns b :: bs => by simp only [Val.scopeSubst, Vals.scopeSubst, Comp.scopeSubst, Comps.scopeSubst, Fields.scopeSubst, Cases.scopeSubst, Clauses.scopeSubst, Bindings.scopeSubst, VTy.scopeSubst_id, VTys.scopeSubst_id, CTys.scopeSubst_id, upScopeSubst_idScope, Comp.scopeSubst_id b, Bindings.scopeSubst_id bs]
end

end Lumo.Soundness.Unified
