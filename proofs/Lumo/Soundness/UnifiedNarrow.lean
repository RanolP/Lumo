import Lumo.Soundness.UnifiedRename

/-! Narrowing: a judgment still holds when its value variables have smaller types and
outer localities. Inference uses it to check a body under the principal type of what it
binds. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-- `Γ'` narrows `Γ`: each variable has a subtype at an outer locality, formed wherever the
original type is. -/
def Narrow (Γ Γ' : ValueContext) : Prop :=
  ∀ (i : Nat) t m, Γ[i]? = some (t, m) →
    ∃ t' m', Γ'[i]? = some (t', m') ∧ SubV t' t ∧ m' <:+ m ∧ (VWF m [] t → VWF m' [] t')

theorem Narrow.refl (Γ : ValueContext) : Narrow Γ Γ := fun _ _ _ hi =>
  ⟨_, _, hi, .refl, List.suffix_refl _, id⟩

theorem Narrow.append (h : Narrow Γ Γ') (ts : ValueContext) : Narrow (ts ++ Γ) (ts ++ Γ') := by
  intro i t m hi
  by_cases hn : i < ts.length
  · rw [List.getElem?_append_left hn] at hi
    exact ⟨t, m, by rw [List.getElem?_append_left hn]; exact hi, .refl, List.suffix_refl _, id⟩
  · rw [List.getElem?_append_right (by omega)] at hi
    obtain ⟨t', m', hi', hs, hm, hw⟩ := h _ _ _ hi
    exact ⟨t', m', by rw [List.getElem?_append_right (by omega)]; exact hi', hs, hm, hw⟩

theorem VWF.shift_iff : VWF (Scope.shift m) B t ↔ VWF m B t :=
  ⟨VWF.caps fun _ h => (Scope.mem_shift_noncall (by intro k hk; cases hk)).mp h,
   VWF.caps fun _ h => (Scope.mem_shift_noncall (by intro k hk; cases hk)).mpr h⟩

theorem Narrow.enter (h : Narrow Γ Γ') (s : Scope) (vs : List VTy) :
    Narrow (enterValues s vs Γ) (enterValues s vs Γ') := by
  intro i t m hi
  unfold enterValues at hi ⊢
  by_cases hn : i < vs.length
  · rw [List.getElem?_append_left (by simpa using hn)] at hi
    exact ⟨t, m, by rw [List.getElem?_append_left (by simpa using hn)]; exact hi, .refl,
      List.suffix_refl _, id⟩
  · rw [List.getElem?_append_right (by simp; omega), List.length_map, List.getElem?_map] at hi
    cases hg : Γ[i - vs.length]? with
    | none => simp [hg] at hi
    | some e =>
      obtain ⟨t0, m0⟩ := e
      simp only [hg, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      obtain ⟨t', m', hi', hs, hm, hw⟩ := h _ _ _ hg
      refine ⟨t', Scope.shift m', ?_, hs, Scope.shift_suffix hm,
        fun hw0 => VWF.shift_iff.mpr (hw (VWF.shift_iff.mp hw0))⟩
      rw [List.getElem?_append_right (by simp; omega), List.length_map, List.getElem?_map, hi']
      rfl

mutual
theorem ValTy.narrow : ValTy sig s A Γ Δ v t m → Narrow Γ Γ' → ValTy sig s A Γ' Δ v t m
  | .var hi hm hw, h => by
    obtain ⟨t', m', hi', hs, hmm, hw'⟩ := h _ _ _ hi
    exact .sub (.var hi' (hmm.trans hm) (hw' hw)) hs hw hmm hm
  | .tag, _ => .tag
  | .cap hc hm, _ => .cap hc hm
  | .tuple hv, h => .tuple (ValsTy.narrow hv h)
  | .thunk hm hw hb, h => .thunk hm hw (CompTy.narrow hb h)
  | .roll hw hv, h => .roll hw (ValTy.narrow hv h)
  | .unroll hv hw hwu, h => .unroll (ValTy.narrow hv h) hw hwu
  | .sub hv hs hw hmm hm', h => .sub (ValTy.narrow hv h) hs hw hmm hm'
  | .plainVar hi hp hw, h => by
    obtain ⟨t', m', hi', hs, _, hw'⟩ := h _ _ _ hi
    have hp' := hs.plain_of hp
    exact .sub (.plainVar hi' hp' (VWF.plain (hw' (VWF.suffix List.nil_suffix hw)) hp')) hs hw
      List.nil_suffix List.nil_suffix
theorem ValsTy.narrow : ValsTy sig s A Γ Δ vs ts m → Narrow Γ Γ' → ValsTy sig s A Γ' Δ vs ts m
  | .nil, _ => .nil
  | .cons hv hs hm, h => .cons (ValTy.narrow hv h) (ValsTy.narrow hs h) hm
theorem CompTy.narrow : CompTy sig s A Γ Δ es c r m → Narrow Γ Γ' → CompTy sig s A Γ' Δ es c r m
  | .var hi hsc he hw, _ => .var hi hsc he hw
  | .ret hv, h => .ret (ValTy.narrow hv h)
  | .letE hc hb, h => .letE (CompTy.narrow hc h) (CompTy.narrow hb (h.append [_]))
  | .force hv, h => .force (ValTy.narrow hv h)
  | .fn hms hw hb hm', h => .fn hms hw (CompTy.narrow hb (h.enter _ _)) hm'
  | .app hf he hv hc, h => .app (CompTy.narrow hf h) he (ValsTy.narrow hv h) (CompsTy.narrow hc h)
  | .global hf hr hv hi hw, h => .global hf hr (ValsTy.narrow hv h) hi hw
  | .bundle hf hn, h => .bundle (FieldsTy.narrow hf h) hn
  | .bundleApp hc hm, h => .bundleApp (CompTy.narrow hc h) hm
  | .matchE hv he hc hw, h => .matchE (ValTy.narrow hv h) he (CasesTy.narrow hc h) hw
  | .dup hv hb, h => .dup (ValTy.narrow hv h) (CompTy.narrow hb (h.append [_]))
  | .drop hv, h => .drop (ValTy.narrow hv h)
  | .handler hms hw hn hc, h => .handler hms hw hn (ClausesTy.narrow hc h)
  | .withE L hw hn hh hms hb, h =>
    .withE L hw hn (BlockHandlersIndependent.narrow hh h) hms
      (fun l hL hl => CompTy.narrow (hb l hL hl) (h.append _))
  | .abortAt ha hm hv hmv, h => .abortAt ha hm (ValTy.narrow hv h) hmv
  | .perform hv ho hvs hw, h => .perform (ValTy.narrow hv h) ho (ValsTy.narrow hvs h) hw
  | .frame hl hw hn hc hms hb, h =>
    .frame hl hw hn (FrameClausesTy.narrow hc h) hms (CompTy.narrow hb h)
  | .sub hc hs hw hmm hm', h => .sub (CompTy.narrow hc h) hs hw hmm hm'
  | .effects hc he, h => .effects (CompTy.narrow hc h) he
  | .plain hc hp, h => .plain (CompTy.narrow hc h) hp
  | .performBot hv hvs, h => .performBot (ValTy.narrow hv h) (ValsTy.narrow hvs h)
  | .globalBot hf hv hl ht hb, h => .globalBot hf (ValsTy.narrow hv h) hl ht hb
  | .botGlobal hc, h => .botGlobal (CompTy.narrow hc h)
theorem CompsTy.narrow : CompsTy sig s A Γ Δ cs rs m → Narrow Γ Γ' → CompsTy sig s A Γ' Δ cs rs m
  | .nil, _ => .nil
  | .cons hc hs hm, h => .cons (CompTy.narrow hc h) (CompsTy.narrow hs h) hm
theorem FieldsTy.narrow : FieldsTy sig s A Γ Δ es fs ts m → Narrow Γ Γ' →
    FieldsTy sig s A Γ' Δ es fs ts m
  | .nil, _ => .nil
  | .cons hc hs hm, h => .cons (CompTy.narrow hc h) (FieldsTy.narrow hs h) hm
theorem CasesTy.narrow : CasesTy sig s A Γ Δ es t mv bs r m → Narrow Γ Γ' →
    CasesTy sig s A Γ' Δ es t mv bs r m
  | .nil, _ => .nil
  | .cons hp hb hs hm, h => .cons hp (CompTy.narrow hb (h.append _)) (CasesTy.narrow hs h) hm
theorem ClausesTy.narrow : ClausesTy sig s A Γ Δ es r cs caps → Narrow Γ Γ' →
    ClausesTy sig s A Γ' Δ es r cs caps
  | .mk L loc declared sound complete hloc bodies keys, h =>
    .mk L loc declared sound complete hloc
      (fun cap op o b hc ho hm l hL hl => CompTy.narrow (bodies cap op o b hc ho hm l hL hl) (h.append _))
      keys
theorem FrameClausesTy.narrow : FrameClausesTy sig s A Γ Δ es l r m cs ns → Narrow Γ Γ' →
    FrameClausesTy sig s A Γ' Δ es l r m cs ns
  | .intro scope loc complete sound hsc hms hloc bodies keys, h =>
    .intro scope loc complete sound hsc hms hloc
      (fun a cap op o b hn ho hm => CompTy.narrow (bodies a cap op o b hn ho hm) (h.append _)) keys
theorem BlockHandlersIndependent.narrow : BlockHandlersIndependent sig s A Γ Δ es r m bs →
    Narrow Γ Γ' → BlockHandlersIndependent sig s A Γ' Δ es r m bs
  | .nil, _ => .nil
  | .cons hh hm hb, h => .cons (CompTy.narrow hh h) hm (BlockHandlersIndependent.narrow hb h)
end

end Lumo.Soundness.Unified
