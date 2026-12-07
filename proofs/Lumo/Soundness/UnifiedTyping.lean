import Lumo.Soundness.UnifiedSyntaxSubst
import Lumo.Soundness.UnifiedTypes
import Lumo.Soundness.UnifiedProgress

/-! Typing infrastructure for unified preservation. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Clauses.labelAbort_of_mem {l : Nat} {cs : List Clause}
    (h : ∀ a op ts b, Clause.mk a op ts b ∈ cs → Comp.labelAbort l b = b) :
    Clauses.labelAbort l cs = cs := by
  induction cs with
  | nil => rfl
  | cons cl cs ih =>
    obtain ⟨a, op, ts, b⟩ := cl
    simp only [Clauses.labelAbort, h a op ts b List.mem_cons_self,
      ih (fun a op ts b hm => h a op ts b (List.mem_cons_of_mem _ hm))]

/- Typed terms contain no unlabelled abort outside handler clauses. -/
mutual
theorem ValTy.stable (l : Nat) : ValTy sig s A Γ Δ v t m → Val.labelAbort l v = v
  | .var _ _ _ | .tag | .cap _ _ | .plainVar _ _ _ => rfl
  | .tuple h => by simp only [Val.labelAbort, ValsTy.stable l h]
  | .thunk _ _ h => by simp only [Val.labelAbort, CompTy.stable l h]
  | .roll _ h => by simp only [Val.labelAbort, ValTy.stable l h]
  | .unroll h _ _ => by simp only [Val.labelAbort, ValTy.stable l h]
  | .sub h _ _ _ _ => ValTy.stable l h
theorem ValsTy.stable (l : Nat) : ValsTy sig s A Γ Δ vs ts m → Vals.labelAbort l vs = vs
  | .nil => rfl
  | .cons h hs _ => by simp only [Vals.labelAbort, ValTy.stable l h, ValsTy.stable l hs]
theorem CompTy.stable (l : Nat) : CompTy sig s A Γ Δ es c r m → Comp.labelAbort l c = c
  | .var _ _ _ _ => rfl
  | .ret h => by simp only [Comp.labelAbort, ValTy.stable l h]
  | .letE h hb => by simp only [Comp.labelAbort, CompTy.stable l h, CompTy.stable l hb]
  | .force h => by simp only [Comp.labelAbort, ValTy.stable l h]
  | .fn _ _ h _ => by simp only [Comp.labelAbort, CompTy.stable l h]
  | .app h _ hv hc => by
    simp only [Comp.labelAbort, CompTy.stable l h, ValsTy.stable l hv, CompsTy.stable l hc]
  | .global _ _ h _ _ => by simp only [Comp.labelAbort, ValsTy.stable l h]
  | .bundle h _ => by simp only [Comp.labelAbort, FieldsTy.stable l h]
  | .bundleApp h _ => by simp only [Comp.labelAbort, CompTy.stable l h]
  | .matchE h _ hc _ => by simp only [Comp.labelAbort, ValTy.stable l h, CasesTy.stable l hc]
  | .dup h hb => by simp only [Comp.labelAbort, ValTy.stable l h, CompTy.stable l hb]
  | .drop h => by simp only [Comp.labelAbort, ValTy.stable l h]
  | .handler _ _ _ _ => rfl
  | .withE L _ _ hh _ hb => by
    obtain ⟨k, hk⟩ := fresh_exists (L ++ Scope.labels s)
    simp only [Comp.labelAbort, BlockHandlersIndependent.stable l hh,
      CompTy.stable l (hb k (fun h => hk (List.mem_append_left _ h)) (fun h => hk (List.mem_append_right _ h)))]
  | .abortAt _ _ h _ => by simp only [Comp.labelAbort, ValTy.stable l h]
  | .perform h _ hv _ => by simp only [Comp.labelAbort, ValTy.stable l h, ValsTy.stable l hv]
  | .frame _ _ _ hc _ hb => by
    simp only [Comp.labelAbort, FrameClausesTy.stable l hc, CompTy.stable l hb]
  | .sub h _ _ _ _ => CompTy.stable l h
  | .effects h _ => CompTy.stable l h
  | .plain h _ => CompTy.stable l h
  | .performBot h hv => by simp only [Comp.labelAbort, ValTy.stable l h, ValsTy.stable l hv]
  | .globalBot _ hv _ _ _ => by simp only [Comp.labelAbort, ValsTy.stable l hv]
  | .botGlobal h => CompTy.stable l h
theorem CompsTy.stable (l : Nat) : CompsTy sig s A Γ Δ cs rs m → Comps.labelAbort l cs = cs
  | .nil => rfl
  | .cons h hs _ => by simp only [Comps.labelAbort, CompTy.stable l h, CompsTy.stable l hs]
theorem FieldsTy.stable (l : Nat) : FieldsTy sig s A Γ Δ es fs ts m → Fields.labelAbort l fs = fs
  | .nil => rfl
  | .cons h hs _ => by simp only [Fields.labelAbort, CompTy.stable l h, FieldsTy.stable l hs]
theorem CasesTy.stable (l : Nat) : CasesTy sig s A Γ Δ es t mv bs r m → Cases.labelAbort l bs = bs
  | .nil => rfl
  | .cons _ h hs _ => by simp only [Cases.labelAbort, CompTy.stable l h, CasesTy.stable l hs]
theorem BlockHandlersIndependent.stable (l : Nat) :
    BlockHandlersIndependent sig s A Γ Δ es r m bs → Bindings.labelAbort l bs = bs
  | .nil => rfl
  | .cons h _ hs => by
    simp only [Bindings.labelAbort, CompTy.stable l h, BlockHandlersIndependent.stable l hs]
theorem FrameClausesTy.stable (l : Nat) :
    FrameClausesTy sig s A Γ Δ es k r m cs ns → Clauses.labelAbort l cs = cs
  | .intro _ _ _ sound _ _ _ bodies _ => Clauses.labelAbort_of_mem fun a op ts b hm => by
    obtain ⟨cap, o, hn, ho, rfl⟩ := sound a op ts b hm
    exact CompTy.stable l (bodies a cap op o b hn ho hm)
end

end Lumo.Soundness.Unified
