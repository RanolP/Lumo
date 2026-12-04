import Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

macro "comp_induction " h:Lean.Parser.Tactic.elimTarget : tactic => `(tactic|
  induction $h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True))

macro "val_induction " h:Lean.Parser.Tactic.elimTarget : tactic => `(tactic|
  induction $h using ValTy.rec
    (motive_2 := fun _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ => True))

theorem included_nil {α : Type} {xs : List α} (h : Included xs []) : xs = [] :=
  List.eq_nil_iff_forall_not_mem.mpr fun x hx => List.not_mem_nil (h x hx)

theorem subC_effects (h : SubC a b) : Included a.effects b.effects := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals simp_all [CTy.effects, Effects.Included]
  all_goals grind

theorem comp_var_scope (h : CompTy sig s A Γ Δ es c r) :
    ∀ i sc t, c = .var i → Δ[i]? = some (sc, t) → Included sc s := by
  comp_induction h
  all_goals first | trivial | (intros; simp_all)

/- Subtyping can widen a thunk's captures, but cannot erase them. -/
def ClosedThunk : VTy → Prop
  | .never => True
  | .union a b => ClosedThunk a ∧ ClosedThunk b
  | .thunk captures _ => captures = []
  | _ => False

def ReturnsClosedThunk : CTy → Prop
  | .ret t => ClosedThunk t
  | _ => False

def FnReturnsClosedThunk : CTy → Prop
  | .fn _ _ _ r => ReturnsClosedThunk r
  | _ => False

theorem subV_closedThunk (h : SubV a b) : ClosedThunk b → ClosedThunk a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [ClosedThunk, Effects.Included]
  all_goals intro he
  all_goals subst_vars
  all_goals exact included_nil (by assumption)

theorem subC_returnsClosedThunk (h : SubC a b) :
    ReturnsClosedThunk b → ReturnsClosedThunk a := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [ReturnsClosedThunk]
  case ret hs => exact subV_closedThunk hs
  all_goals grind

theorem subC_fnReturnsClosedThunk (h : SubC a b) :
    FnReturnsClosedThunk b → FnReturnsClosedThunk a := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [FnReturnsClosedThunk]
  case fn => exact subC_returnsClosedThunk (by assumption)
  all_goals grind

theorem closedThunk_shift (t : VTy) : ClosedThunk t → ClosedThunk t.shift := by
  cases t with
  | union a b =>
    exact fun h => ⟨closedThunk_shift a h.1, closedThunk_shift b h.2⟩
  | thunk captures r =>
    intro h
    change captures = [] at h
    simp [VTy.shift, VTy.scopeSubst, Scope.subst, h, ClosedThunk]
  | never => simp [VTy.shift, VTy.scopeSubst, ClosedThunk]
  | tag _ | tuple _ | var _ | mu _ _ | cap _ => exact False.elim
termination_by sizeOf t

theorem returnsClosedThunk_shift (r : CTy) :
    ReturnsClosedThunk r → ReturnsClosedThunk r.shift := by
  cases r <;> simp only [ReturnsClosedThunk]
  case ret t => exact closedThunk_shift t
  all_goals exact False.elim

theorem closed_thunk_computation_var_absurd (h : ValTy sig s A Γ Δ v t) :
    ∀ i depth rest r, v = .thunk (.var i) → Δ[i]? = some (.call depth :: rest, r) → ClosedThunk t → False := by
  val_induction h
  all_goals try trivial
  case thunk hi hw hb ih =>
    intro i depth rest r eq hd hc
    cases eq
    change _ = [] at hc
    have hm := comp_var_scope hb i _ r rfl hd
    rw [hc] at hm
    exact List.not_mem_nil (hm _ List.mem_cons_self)
  case sub h hs wf ih =>
    intro i depth rest r eq hi hc
    exact ih i depth rest r eq hi (subV_closedThunk hs hc)
  all_goals intros
  all_goals simp_all

theorem ret_closed_thunk_var_absurd (h : CompTy sig s A Γ Δ es c r) :
    ∀ i depth rest t, c = .ret (.thunk (.var i)) → Δ[i]? = some (.call depth :: rest, t) →
      ReturnsClosedThunk r → False := by
  comp_induction h
  all_goals try trivial
  all_goals intros
  all_goals simp_all
  all_goals first
    | exact closed_thunk_computation_var_absurd (by assumption) _ _ _ _ rfl
        (by assumption) (by assumption)
    | solve_by_elim (maxDepth := 8) [subC_returnsClosedThunk]

theorem closed_thunk_fn_absurd (h : CompTy sig s A Γ Δ es c r) :
    ∀ param, c = .fn [] [] [param] (.ret (.thunk (.var 0))) →
      FnReturnsClosedThunk r → False := by
  comp_induction h
  all_goals try trivial
  all_goals intros
  all_goals simp_all
  all_goals first
    | exact ret_closed_thunk_var_absurd (by assumption) 0 0 _ _ rfl rfl
        (returnsClosedThunk_shift _ (by assumption))
    | solve_by_elim (maxDepth := 8) [subC_fnReturnsClosedThunk]

theorem subC_effects_empty (h : SubC a b) (he : b.effects = []) : a.effects = [] :=
  included_nil (by simpa only [he] using subC_effects h)

theorem subCs_effects_empty (h : SubCs as bs) :
    (∀ r ∈ bs, r.effects = []) → ∀ r ∈ as, r.effects = [] := by
  induction h using SubCs.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all
  all_goals grind [subC_effects_empty]

def PureComputationParameters : CTy → Prop
  | .fn _ _ cs _ => ∀ r ∈ cs, r.effects = []
  | _ => False

theorem subC_pureParameters (h : SubC a b) :
    PureComputationParameters a → PureComputationParameters b := by
  induction h using SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [PureComputationParameters]
  case fn => exact subCs_effects_empty (by assumption)
  all_goals grind

theorem literal_pureParameters (h : CompTy sig s A Γ Δ es c r) :
    ∀ fs vs cs b, c = .fn fs vs cs b → (∀ t ∈ cs, t.effects = []) →
      PureComputationParameters r := by
  comp_induction h
  all_goals try trivial
  all_goals intros
  all_goals simp_all
  all_goals first | assumption | grind [subC_pureParameters]

theorem literal_single_pureParameter (h : CompTy sig s A Γ Δ es c r)
    (he : c = .fn [] [] [param] b) (hp : param.effects = []) :
    PureComputationParameters r :=
  literal_pureParameters h [] [] [param] b he (by simpa using hp)

/- Exhaustiveness supplies a witness; list order supplies its first occurrence. -/
theorem first_match_exists (bs : List (Pat × Comp)) (w : Val)
    (h : ∃ pat b captures, (pat, b) ∈ bs ∧ Matches pat w captures) :
    ∃ pre pat b post captures,
      bs = pre ++ (pat, b) :: post ∧
      (∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p w caps) ∧
      Matches pat w captures := by
  classical
  induction bs with
  | nil => simp at h
  | cons pb bs ih =>
    obtain ⟨pat, b⟩ := pb
    by_cases hm : ∃ caps, Matches pat w caps
    · obtain ⟨caps, hm⟩ := hm
      exact ⟨[], pat, b, bs, caps, rfl, by simp, hm⟩
    · obtain ⟨p, body, caps, hmem, hmatch⟩ := h
      have htail : (p, body) ∈ bs := by
        rcases List.mem_cons.mp hmem with heq | ht
        · cases heq
          exact False.elim (hm ⟨caps, hmatch⟩)
        · exact ht
      obtain ⟨pre, p, body, post, caps, he, hpre, hmatch⟩ :=
        ih ⟨p, body, caps, htail, hmatch⟩
      refine ⟨(pat, b) :: pre, p, body, post, caps, ?_, ?_, hmatch⟩
      · simp [he]
      · intro p body hp
        rcases List.mem_cons.mp hp with heq | ht
        · cases heq
          exact hm
        · exact hpre p body ht

end Lumo.Soundness.Unified
