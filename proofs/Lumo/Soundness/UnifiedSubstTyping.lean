import Lumo.Soundness.UnifiedTransport
import Lumo.Soundness.UnifiedTyping

/-! Substituting typed values and computations for variables preserves typing. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def ContextLabels (Δ : ComputationContext) : List Nat := Δ.flatMap fun e => Scope.labels e.1

/- Values come from one base scope and move to each use site; computations are typed
in the scope their variable records and weaken to each use site. -/
structure SubOK (sig : Signature) (s0 : Scope) (A0 : AbortEnv) (σv : Nat → Val) (σc : Nat → Comp)
    (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext)
    (Γ' : List VTy) (Δ' : ComputationContext) : Prop where
  base : ∀ l u, A0.lookup l = some u → Resource.abort l ∈ s0 → Resource.abort l ∈ s → A.lookup l = some u
  vals : ∀ i t, Γ[i]? = some t →
    (∃ j, σv i = .var j ∧ Γ'[j]? = some t) ∨ (ValTy sig s0 A0 Γ' Δ' (σv i) t ∧ (σv i).FrameFree)
  comps : ∀ i sc q, Δ[i]? = some (sc, q) →
    (∃ j sc', σc i = .var j ∧ Δ'[j]? = some (sc', q) ∧ Included sc' sc) ∨
    (∃ Ac, CompTy sig sc Ac Γ' Δ' q.effects (σc i) q ∧ FrameFree (σc i) ∧
      ∀ l u, Ac.lookup l = some u → Resource.abort l ∈ sc → Resource.abort l ∈ s → A.lookup l = some u)
  vstable : ∀ l i, Val.labelAbort l (σv i) = σv i
  cstable : ∀ l i, Comp.labelAbort l (σc i) = σc i

theorem RenOK.prefix (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext) (ts : List VTy) :
    RenOK idScope (ts.length + ·) (0 + ·) s A Γ Δ s A (ts ++ Γ) Δ where
  scope := by rw [Scope.subst_id]; exact fun _ h => h
  abort := by intro l t hm _; rw [VTy.scopeSubst_id]; exact hm
  vals := by
    intro i t hi
    rw [VTy.scopeSubst_id, List.getElem?_append_right (by omega)]
    simpa using hi
  comps := by
    intro i sc q hi
    exact ⟨sc, by rw [CTy.scopeSubst_id, Nat.zero_add]; exact hi, by rw [Scope.subst_id]; exact fun _ h => h⟩

theorem RenOK.shiftIn (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext)
    (pc : Scope) (vs : List VTy) (cs : List CTy) :
    RenOK (fun k => [.call (k + 1)]) (vs.length + ·) (cs.length + ·) s A Γ Δ (Scope.shift s) (shiftAbortEnv A)
      ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ) where
  scope := by rw [Scope.shift_eq]; exact fun _ h => h
  abort := by intro l t hm _; rw [shiftAbortEnv_lookup, hm]; rfl
  vals := by
    intro i t hi
    rw [List.getElem?_map, List.getElem?_append_right (by omega)]
    simp [hi]; rfl
  comps := by
    intro i sc q hi
    exact ⟨Scope.shift sc, enterContext_outer hi, by rw [Scope.shift_eq]; exact fun _ h => h⟩

section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

theorem ValTy.prefix (h : ValTy sig s A Γ Δ v t) (ff : v.FrameFree) (ts : List VTy) :
    ValTy sig s A (ts ++ Γ) Δ (v.rename (ts.length + ·) (0 + ·)) t := by
  have := ValTy.ren hsig hcl h ff (RenOK.prefix s A Γ Δ ts)
  rwa [Val.scopeSubst_id, VTy.scopeSubst_id] at this

theorem CompTy.prefix (h : CompTy sig s A Γ Δ es c r) (ff : FrameFree c) (ts : List VTy) :
    CompTy sig s A (ts ++ Γ) Δ es (c.rename (ts.length + ·) (0 + ·)) r := by
  have := CompTy.ren hsig hcl h ff (RenOK.prefix s A Γ Δ ts)
  rwa [Comp.scopeSubst_id, CTy.scopeSubst_id] at this

theorem SubOK.append (h : SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ') (ts : List VTy) :
    SubOK sig s0 A0 (upVal ts.length 0 σv) (upComp ts.length 0 σc) s A (ts ++ Γ) Δ (ts ++ Γ') Δ' where
  base := h.base
  vals := by
    intro i t hi
    by_cases hn : i < ts.length
    · left
      refine ⟨i, by simp [upVal, hn], ?_⟩
      rw [List.getElem?_append_left hn] at hi
      rw [List.getElem?_append_left hn]; exact hi
    · rw [List.getElem?_append_right (by omega)] at hi
      have hv : upVal ts.length 0 σv i = (σv (i - ts.length)).rename (ts.length + ·) (0 + ·) := by
        simp [upVal, hn]
      rw [hv]
      rcases h.vals _ _ hi with ⟨j, hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        refine ⟨ts.length + j, by rw [hj]; rfl, ?_⟩
        rw [List.getElem?_append_right (by omega)]; simpa using hΓ
      · right
        exact ⟨ValTy.prefix hsig hcl ht ff ts, (Val.frameFree_rename _ _ _).mpr ff⟩
  comps := by
    intro i sc q hi
    have hc : upComp ts.length 0 σc i = (σc i).rename (ts.length + ·) (0 + ·) := by
      simp [upComp]
    rw [hc]
    rcases h.comps _ _ _ hi with ⟨j, sc', hj, hΔ, hs⟩ | ⟨Ac, ht, ff, ha⟩
    · left; exact ⟨j, sc', by rw [hj]; simp [Comp.rename], hΔ, hs⟩
    · right; exact ⟨Ac, CompTy.prefix hsig hcl ht ff ts, (Comp.frameFree_rename _ _ _).mpr ff, ha⟩
  vstable := fun l => upVal_labelAbort _ _ _ l (h.vstable l)
  cstable := fun l => upComp_labelAbort _ _ _ l (h.cstable l)

theorem SubOK.fn (h : SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ') (pc : Scope) (vs : List VTy) (cs : List CTy) :
    SubOK sig (Scope.shift s0) (shiftAbortEnv A0) (upCallVal vs.length cs.length σv)
      (upCallComp vs.length cs.length σc) (.call 0 :: Scope.shift s) (shiftAbortEnv A)
      ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ) ((vs ++ Γ').map VTy.shift) (enterContext pc cs Δ') where
  base := by
    intro l u hm h0 hs
    rw [shiftAbortEnv_lookup] at hm ⊢
    cases hA : A0.lookup l with
    | none => rw [hA] at hm; cases hm
    | some u0 =>
      rw [hA] at hm
      rw [h.base l u0 hA (abort_mem_shift (List.mem_cons_of_mem _ h0)) (abort_mem_shift hs)]
      exact hm
  vals := by
    intro i t hi
    obtain ⟨t0, ht0, rfl⟩ := lookup_map hi
    by_cases hn : i < vs.length
    · left
      refine ⟨i, by simp [upCallVal, hn], ?_⟩
      rw [List.getElem?_append_left hn] at ht0
      rw [List.getElem?_map, List.getElem?_append_left hn, ht0]; rfl
    · rw [List.getElem?_append_right (by omega)] at ht0
      have hv : upCallVal vs.length cs.length σv i =
          ((σv (i - vs.length)).rename (vs.length + ·) (cs.length + ·)).scopeSubst fun k => [.call (k + 1)] := by
        simp [upCallVal, hn]
      rw [hv]
      rcases h.vals _ _ ht0 with ⟨j, hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        refine ⟨vs.length + j, by rw [hj]; rfl, ?_⟩
        rw [List.getElem?_map, List.getElem?_append_right (by omega)]; simp [hΓ]
      · right
        refine ⟨?_, (Val.frameFree_scopeSubst _ _).mpr ((Val.frameFree_rename _ _ _).mpr ff)⟩
        exact ValTy.ren hsig hcl ht ff (RenOK.shiftIn s0 A0 Γ' Δ' pc vs cs)
  comps := by
    intro i sc q hi
    rcases enterContext_lookup hi with ⟨hn, rfl, c, hc, rfl⟩ | ⟨hn, sc0, q0, hq, rfl, rfl⟩
    · left
      exact ⟨i, _, by simp [upCallComp, hn], enterContext_param hc, fun _ h => h⟩
    · have hv : upCallComp vs.length cs.length σc i =
          ((σc (i - cs.length)).rename (vs.length + ·) (cs.length + ·)).scopeSubst fun k => [.call (k + 1)] := by
        have : ¬ i < cs.length := by omega
        simp [upCallComp, this]
      rw [hv]
      rcases h.comps _ _ _ hq with ⟨j, sc', hj, hΔ, hs⟩ | ⟨Ac, ht, ff, ha⟩
      · left
        exact ⟨cs.length + j, Scope.shift sc', by rw [hj]; rfl, enterContext_outer hΔ, Scope.shift_mono hs⟩
      · right
        refine ⟨shiftAbortEnv Ac, ?_, (Comp.frameFree_scopeSubst _ _).mpr ((Comp.frameFree_rename _ _ _).mpr ff), ?_⟩
        · have := CompTy.ren hsig hcl ht ff (RenOK.shiftIn sc0 Ac Γ' Δ' pc vs cs)
          unfold CTy.shift
          rw [CTy.effects_scopeSubst]
          exact this
        · intro l u hm h0 hs
          rw [shiftAbortEnv_lookup] at hm ⊢
          cases hA : Ac.lookup l with
          | none => rw [hA] at hm; cases hm
          | some u0 =>
            rw [hA] at hm
            rw [ha l u0 hA (abort_mem_shift (List.mem_cons_of_mem _ h0)) (abort_mem_shift hs)]
            exact hm
  vstable := fun l => upCallVal_labelAbort _ _ _ l (h.vstable l)
  cstable := fun l => upCallComp_labelAbort _ _ _ l (h.cstable l)
end

theorem SubOK.withScope (h : SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ') (front : Scope)
    (ha : ∀ k, Resource.abort k ∉ front) : SubOK sig s0 A0 σv σc (front ++ s) A Γ Δ Γ' Δ' where
  base := by
    intro l u hm h0 hs
    rcases List.mem_append.mp hs with hs | hs
    · exact absurd hs (ha l)
    · exact h.base l u hm h0 hs
  vals := h.vals
  comps := by
    intro i sc q hi
    rcases h.comps i sc q hi with h1 | ⟨Ac, ht, ff, hA⟩
    · exact .inl h1
    · refine .inr ⟨Ac, ht, ff, ?_⟩
      intro l u hm h0 hs
      rcases List.mem_append.mp hs with hs | hs
      · exact absurd hs (ha l)
      · exact hA l u hm h0 hs
  vstable := h.vstable
  cstable := h.cstable

theorem SubOK.thunk (h : SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ') (captures : Scope)
    (hi : Included captures s) :
    SubOK sig s0 A0 σv σc captures (AbortEnv.restrict A captures) Γ Δ Γ' Δ' where
  base := by
    intro l u hm h0 hs
    rw [AbortEnv.lookup_restrict hs]
    exact h.base l u hm h0 (hi _ hs)
  vals := h.vals
  comps := by
    intro i sc q hq
    rcases h.comps i sc q hq with h1 | ⟨Ac, ht, ff, hA⟩
    · exact .inl h1
    · refine .inr ⟨Ac, ht, ff, ?_⟩
      intro l u hm h0 hs
      rw [AbortEnv.lookup_restrict hs]
      exact hA l u hm h0 (hi _ hs)
  vstable := h.vstable
  cstable := h.cstable

theorem abort_mem_labels {s : Scope} (h : Resource.abort l ∈ s) : l ∈ Scope.labels s :=
  List.mem_flatMap.mpr ⟨_, h, by simp [Resource.labels]⟩

theorem SubOK.clause (h : SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ') (l : Nat) (r : VTy)
    (h0 : l ∉ Scope.labels s0) (hΔ : l ∉ ContextLabels Δ) :
    SubOK sig s0 A0 σv σc (.abort l :: s) ((l, r) :: A) Γ Δ Γ' Δ' where
  base := by
    intro k u hm hk hs
    by_cases he : k = l
    · subst he; exact absurd (abort_mem_labels hk) h0
    · rw [AbortEnv.lookup_cons_ne _ _ he]
      rcases List.mem_cons.mp hs with hs | hs
      · cases hs; exact absurd rfl he
      · exact h.base k u hm hk hs
  vals := h.vals
  comps := by
    intro i sc q hq
    rcases h.comps i sc q hq with h1 | ⟨Ac, ht, ff, hA⟩
    · exact .inl h1
    · refine .inr ⟨Ac, ht, ff, ?_⟩
      intro k u hm hk hs
      by_cases he : k = l
      · subst he
        exact absurd (List.mem_flatMap.mpr ⟨_, List.mem_of_getElem? hq, abort_mem_labels hk⟩) hΔ
      · rw [AbortEnv.lookup_cons_ne _ _ he]
        rcases List.mem_cons.mp hs with hs | hs
        · cases hs; exact absurd rfl he
        · exact hA k u hm hk hs
  vstable := h.vstable
  cstable := h.cstable

theorem unrollValue_typed (h : ValTy sig s A Γ Δ u (.mu x t)) (hw : VWF s [] (.mu x t))
    (hwu : VWF s [] (t.subst x (.mu x t))) : ValTy sig s A Γ Δ (unrollValue u) (t.subst x (.mu x t)) := by
  cases u with
  | roll w => exact val_roll_inv h w x t rfl ⟨rfl, rfl⟩
  | _ => exact .unroll h hw hwu

theorem Fields.fst_subst (σv : Nat → Val) (σc : Nat → Comp) (fs : List (String × Comp)) :
    (Fields.subst σv σc fs).map Prod.fst = fs.map Prod.fst := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, b⟩ := f; simp [Fields.subst, ih]

theorem Cases.mem_subst {σv : Nat → Val} {σc : Nat → Comp} {bs : List (Pat × Comp)}
    (h : (p, b) ∈ bs) :
    (p, b.subst (upVal p.arity 0 σv) (upComp p.arity 0 σc)) ∈ Cases.subst σv σc bs := by
  induction bs with
  | nil => cases h
  | cons pb bs ih =>
    obtain ⟨p0, b0⟩ := pb
    simp only [Cases.subst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.keys_subst (σv : Nat → Val) (σc : Nat → Comp) (cs : List Clause) :
    Clauses.keys (Clauses.subst σv σc cs) = Clauses.keys cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih => obtain ⟨a, op, ts, b⟩ := c; simp_all [Clauses.subst, Clauses.keys, Clause.key]

theorem Clauses.mem_subst {σv : Nat → Val} {σc : Nat → Comp} {cs : List Clause}
    (h : Clause.mk a op ts b' ∈ Clauses.subst σv σc cs) :
    ∃ b, Clause.mk a op ts b ∈ cs ∧ b' = b.subst (upVal ts.length 0 σv) (upComp ts.length 0 σc) := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.subst] at h
    rcases List.mem_cons.mp h with he | h
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, rfl, rfl⟩ := he
      exact ⟨b0, List.mem_cons_self, rfl⟩
    · obtain ⟨b, hm, h1⟩ := ih h
      exact ⟨b, List.mem_cons_of_mem _ hm, h1⟩

theorem Clauses.mem_subst_of {σv : Nat → Val} {σc : Nat → Comp} {cs : List Clause}
    (h : Clause.mk a op ts b ∈ cs) :
    Clause.mk a op ts (b.subst (upVal ts.length 0 σv) (upComp ts.length 0 σc)) ∈ Clauses.subst σv σc cs := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.subst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

set_option linter.unusedSectionVars false in
section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

mutual
theorem ValTy.subst : ValTy sig s A Γ Δ v t → v.FrameFree → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    ValTy sig s A Γ' Δ' (v.subst σv σc) t
  | .var hi hw, _, h => by
    rcases h.vals _ _ hi with ⟨j, hj, hΓ⟩ | ⟨ht, ff⟩
    · simp only [Val.subst, hj]; exact .var hΓ hw
    · exact ValTy.transport hsig hcl ht ff s A hw h.base
  | .tag, _, _ => .tag
  | .cap hm, _, _ => .cap hm
  | .tuple hv, ff, h => .tuple (ValsTy.subst hv ff h)
  | .thunk hi hw hb, ff, h => .thunk hi hw (CompTy.subst hb ff (h.thunk _ hi))
  | .roll hw hv, ff, h => .roll hw (ValTy.subst hv ff h)
  | .unroll hv hw hwu, ff, h => unrollValue_typed (ValTy.subst hv ff h) hw hwu
  | .sub hv hs hw, ff, h => .sub (ValTy.subst hv ff h) hs hw
theorem ValsTy.subst : ValsTy sig s A Γ Δ vs ts → Vals.FrameFree vs → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    ValsTy sig s A Γ' Δ' (Vals.subst σv σc vs) ts
  | .nil, _, _ => .nil
  | .cons hv hs, ff, h => .cons (ValTy.subst hv ff.1 h) (ValsTy.subst hs ff.2 h)
theorem CompTy.subst : CompTy sig s A Γ Δ es c r → FrameFree c → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    CompTy sig s A Γ' Δ' es (c.subst σv σc) r
  | .var hi hd he hw, _, h => by
    rcases h.comps _ _ _ hi with ⟨j, sc', hj, hΔ, hs⟩ | ⟨Ac, ht, ff, ha⟩
    · simp only [Comp.subst, hj]; exact .var hΔ (Included.trans' hs hd) he hw
    · exact .effects (CompTy.weaken hsig hcl ht ff hd (fun l u hm hl => ha l u hm hl (hd _ hl))) he
  | .ret hv, ff, h => .ret (ValTy.subst hv ff h)
  | .letE hc hb, ff, h => .letE (CompTy.subst hc ff.1 h) (CompTy.subst hb ff.2 (h.append hsig hcl [_]))
  | .force hv, ff, h => .force (ValTy.subst hv ff h)
  | .fn pc hpc hcs hw hb, ff, h => .fn pc hpc hcs hw (CompTy.subst hb ff (h.fn hsig hcl pc _ _))
  | .app hf he hv hc, ff, h =>
    .app (CompTy.subst hf ff.1 h) he (ValsTy.subst hv ff.2.1 h) (CompsTy.subst hc ff.2.2 h)
  | .global hf hr hv hi hw, ff, h => .global hf hr (ValsTy.subst hv ff h) hi hw
  | .bundle hf hn, ff, h => .bundle (FieldsTy.subst hf ff h) (by rw [Fields.fst_subst]; exact hn)
  | .bundleApp hc hm, ff, h => .bundleApp (CompTy.subst hc ff h) hm
  | .matchE hv he hc, ff, h => by
    refine .matchE (ValTy.subst hv ff.1 h) ?_ (CasesTy.subst hc ff.2 h)
    intro w hw
    obtain ⟨p, b, caps, hm, hmatch⟩ := he w hw
    exact ⟨p, _, caps, Cases.mem_subst hm, hmatch⟩
  | .dup hv hb, ff, h => .dup (ValTy.subst hv ff.1 h) (CompTy.subst hb ff.2 (h.append hsig hcl [_]))
  | .drop hv, ff, h => .drop (ValTy.subst hv ff h)
  | .handler hw hn hc, ff, h => .handler hw hn (ClausesTy.subst hc ff h)
  | @CompTy.withE _ _ r bs A Γ Δ es b L hw hn hh hb, ff, h => by
    simp only [Comp.subst]
    refine .withE L hw (by rw [Bindings.names_subst]; exact hn) (BlockHandlersIndependent.subst hh ff.1 h) ?_
    intro l hL hl
    rw [Bindings.names_subst]
    have := CompTy.subst (hb l hL hl) ff.2
      ((h.withScope (capScope l (Bindings.names bs)) (fun k => capScope_no_abort l k _)).append hsig hcl
        (capTypes l (Bindings.names bs)))
    rwa [capTypes_length] at this
  | .abortAt ha hm hv, ff, h => .abortAt ha hm (ValTy.subst hv ff h)
  | .perform hv ho hvs hw, ff, h => .perform (ValTy.subst hv ff.1 h) ho (ValsTy.subst hvs ff.2 h) hw
  | .frame _ _ _ _ _, ff, _ => ff.elim
  | .sub hc hs hw, ff, h => .sub (CompTy.subst hc ff h) hs hw
  | .effects hc he, ff, h => .effects (CompTy.subst hc ff h) he
theorem CompsTy.subst : CompsTy sig s A Γ Δ cs rs → Comps.FrameFree cs → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    CompsTy sig s A Γ' Δ' (Comps.subst σv σc cs) rs
  | .nil, _, _ => .nil
  | .cons hc hs, ff, h => .cons (CompTy.subst hc ff.1 h) (CompsTy.subst hs ff.2 h)
theorem FieldsTy.subst : FieldsTy sig s A Γ Δ es fs ts → Fields.FrameFree fs → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    FieldsTy sig s A Γ' Δ' es (Fields.subst σv σc fs) ts
  | .nil, _, _ => .nil
  | .cons hc hs, ff, h => .cons (CompTy.subst hc ff.1 h) (FieldsTy.subst hs ff.2 h)
theorem CasesTy.subst : CasesTy sig s A Γ Δ es t bs r → Cases.FrameFree bs → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    CasesTy sig s A Γ' Δ' es t (Cases.subst σv σc bs) r
  | .nil, _, _ => .nil
  | .cons hp hb hs, ff, h => by
    have := CompTy.subst hb ff.1 (h.append hsig hcl _)
    rw [patternBindings_length] at this
    exact .cons hp this (CasesTy.subst hs ff.2 h)
theorem ClausesTy.subst : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs →
    SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    ClausesTy sig s A Γ' Δ' es r (Clauses.subst σv σc cs) caps
  | .mk L declared sound complete bodies keys, ff, h => by
    refine .mk (L ++ Scope.labels s0 ++ ContextLabels Δ) declared ?_ ?_ ?_ (by rw [Clauses.keys_subst]; exact keys)
    · intro cap op ts b hm
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_subst hm
      exact sound _ _ _ _ hm0
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨_, Clauses.mem_subst_of hb⟩
    · intro cap op o b hc ho hm l hL hl
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_subst hm
      have hL0 : l ∉ L := fun x => hL (List.mem_append_left _ (List.mem_append_left _ x))
      have hs0 : l ∉ Scope.labels s0 := fun x => hL (List.mem_append_left _ (List.mem_append_right _ x))
      have hΔ : l ∉ ContextLabels Δ := fun x => hL (List.mem_append_right _ x)
      have := CompTy.subst (bodies cap op o b0 hc ho hm0 l hL0 hl)
        ((Comp.frameFree_labelAbort b0 l).mpr (Clauses.frameFree_mem ff hm0))
        ((h.clause l r hs0 hΔ).append hsig hcl o.params)
      rwa [← Comp.labelAbort_subst b0 l _ _ (upVal_labelAbort _ _ _ l (h.vstable l))
        (upComp_labelAbort _ _ _ l (h.cstable l))] at this
theorem BlockHandlersIndependent.subst : BlockHandlersIndependent sig s A Γ Δ es r bs →
    Bindings.FrameFree bs → SubOK sig s0 A0 σv σc s A Γ Δ Γ' Δ' →
    BlockHandlersIndependent sig s A Γ' Δ' es r (Bindings.subst σv σc bs)
  | .nil, _, _ => .nil
  | .cons hh hb, ff, h => .cons (CompTy.subst hh ff.1 h) (BlockHandlersIndependent.subst hb ff.2 h)
end
end

theorem ValsTy.get (h : ValsTy sig s A Γ Δ vs ts) :
    ∀ (i : Nat) (t : VTy), ts[i]? = some t → ∃ v, vs[i]? = some v ∧ ValTy sig s A Γ Δ v t := by
  induction vs generalizing ts with
  | nil => cases h; intro i t ht; simp at ht
  | cons w ws ih =>
    cases h with
    | cons hv hs =>
      intro i t ht
      cases i with
      | zero => cases ht; exact ⟨_, rfl, hv⟩
      | succ i => exact ih hs i t ht

theorem CompsTy.get (h : CompsTy sig s A Γ Δ cs rs) :
    ∀ (i : Nat) (r : CTy), rs[i]? = some r → ∃ c, cs[i]? = some c ∧ CompTy sig s A Γ Δ r.effects c r := by
  induction cs generalizing rs with
  | nil => cases h; intro i r hr; simp at hr
  | cons w ws ih =>
    cases h with
    | cons hc hs =>
      intro i r hr
      cases i with
      | zero => cases hr; exact ⟨_, rfl, hc⟩
      | succ i => exact ih hs i r hr

theorem Vals.frameFree_get {vs : List Val} (h : Vals.FrameFree vs) :
    ∀ (i : Nat) (v : Val), vs[i]? = some v → v.FrameFree := by
  induction vs with
  | nil => intro i v hv; simp at hv
  | cons w ws ih =>
    intro i v hv
    cases i with
    | zero => cases hv; exact h.1
    | succ i => exact ih h.2 i v hv

theorem Comps.frameFree_get {cs : List Comp} (h : Comps.FrameFree cs) :
    ∀ (i : Nat) (c : Comp), cs[i]? = some c → Unified.FrameFree c := by
  induction cs with
  | nil => intro i c hc; simp at hc
  | cons w ws ih =>
    intro i c hc
    cases i with
    | zero => cases hc; exact h.1
    | succ i => exact ih h.2 i c hc

theorem ValsTy.stable_get (h : ValsTy sig s A Γ Δ vs ts) (l : Nat) :
    ∀ i, Val.labelAbort l (valueArgs vs i) = valueArgs vs i := by
  intro i
  unfold valueArgs
  cases hv : vs[i]? with
  | none => rfl
  | some v =>
    obtain ⟨t, ht⟩ : ∃ t, ts[i]? = some t := by
      have hl := vals_length h
      have hi : i < vs.length := (List.getElem?_eq_some_iff.mp hv).1
      exact ⟨ts[i], List.getElem?_eq_getElem (by omega)⟩
    obtain ⟨v', hv', hty⟩ := h.get i t ht
    rw [hv] at hv'; cases hv'
    exact ValTy.stable l hty

theorem CompsTy.stable_get (h : CompsTy sig s A Γ Δ cs rs) (l : Nat) :
    ∀ i, Comp.labelAbort l (compArgs cs i) = compArgs cs i := by
  intro i
  unfold compArgs
  cases hc : cs[i]? with
  | none => rfl
  | some c =>
    obtain ⟨r, hr⟩ : ∃ r, rs[i]? = some r := by
      have hl := comps_length h
      have hi : i < cs.length := (List.getElem?_eq_some_iff.mp hc).1
      exact ⟨rs[i], List.getElem?_eq_getElem (by omega)⟩
    obtain ⟨c', hc', hty⟩ := h.get i r hr
    rw [hc] at hc'; cases hc'
    exact CompTy.stable l hty

/- Arguments for a prefix of value and computation variables: values typed in a base scope
that agrees with the target on shared abort boundaries, computations in the target scope. -/
theorem SubOK.args (hv : ValsTy sig s0 A0 Γ Δ vs ts) (ffv : Vals.FrameFree vs)
    (hc : CompsTy sig s A Γ Δ cs rs) (ffc : Comps.FrameFree cs)
    (hbase : ∀ l u, A0.lookup l = some u → Resource.abort l ∈ s0 → Resource.abort l ∈ s → A.lookup l = some u) :
    SubOK sig s0 A0 (valueArgs vs) (compArgs cs) s A (ts ++ Γ) (rs.map (fun c => (s, c)) ++ Δ) Γ Δ where
  base := hbase
  vals := by
    intro i t hi
    have hl := vals_length hv
    by_cases hn : i < ts.length
    · right
      rw [List.getElem?_append_left hn] at hi
      obtain ⟨v, hvi, ht⟩ := hv.get i t hi
      have : valueArgs vs i = v := by simp [valueArgs, hvi]
      rw [this]
      exact ⟨ht, Vals.frameFree_get ffv i v hvi⟩
    · left
      rw [List.getElem?_append_right (by omega)] at hi
      refine ⟨i - vs.length, ?_, by rw [hl]; exact hi⟩
      simp [valueArgs, List.getElem?_eq_none (show vs.length ≤ i by omega)]
  comps := by
    intro i sc q hi
    have hl := comps_length hc
    by_cases hn : i < rs.length
    · right
      rw [List.getElem?_append_left (by simpa using hn)] at hi
      obtain ⟨r, hr, he⟩ := lookup_map hi
      simp only [Prod.mk.injEq] at he
      obtain ⟨rfl, rfl⟩ := he
      obtain ⟨c, hci, ht⟩ := hc.get i _ hr
      have : compArgs cs i = c := by simp [compArgs, hci]
      rw [this]
      exact ⟨A, ht, Comps.frameFree_get ffc i c hci, fun l u hm _ _ => hm⟩
    · left
      rw [List.getElem?_append_right (by simp; omega), List.length_map] at hi
      refine ⟨i - cs.length, sc, ?_, by rw [hl]; exact hi, fun _ h => h⟩
      simp [compArgs, List.getElem?_eq_none (show cs.length ≤ i by omega)]
  vstable := fun l => ValsTy.stable_get hv l
  cstable := fun l => CompsTy.stable_get hc l

set_option linter.unusedSectionVars false in
section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

theorem CompTy.instantiate (hb : CompTy sig s A (ts ++ Γ) (rs.map (fun c => (s, c)) ++ Δ) es b r)
    (ffb : FrameFree b) (hv : ValsTy sig s0 A0 Γ Δ vs ts) (ffv : Vals.FrameFree vs)
    (hc : CompsTy sig s A Γ Δ cs rs) (ffc : Comps.FrameFree cs)
    (hbase : ∀ l u, A0.lookup l = some u → Resource.abort l ∈ s0 → Resource.abort l ∈ s → A.lookup l = some u) :
    CompTy sig s A Γ Δ es (Unified.instantiate b vs cs) r :=
  CompTy.subst hsig hcl hb ffb (SubOK.args hv ffv hc ffc hbase)

theorem CompTy.instantiate_vals (hb : CompTy sig s A (ts ++ Γ) Δ es b r) (ffb : FrameFree b)
    (hv : ValsTy sig s A Γ Δ vs ts) (ffv : Vals.FrameFree vs) :
    CompTy sig s A Γ Δ es (Unified.instantiate b vs []) r :=
  CompTy.instantiate hsig hcl (rs := []) (by simpa using hb) ffb hv ffv .nil trivial (fun _ _ hm _ _ => hm)
end

end Lumo.Soundness.Unified
