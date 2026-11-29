import Lumo.Locality

namespace Lumo.Modes
open Lumo.Locality

/-- Capture annotations may change while the type constructors stay fixed. -/
inductive SameShape : CTy → CTy → Prop where
  | unit : SameShape .unit .unit
  | thunk : SameShape T U → SameShape (.thunk cs T) (.thunk ds U)
  | pair : SameShape A C → SameShape B D → SameShape (.pair A B) (.pair C D)

inductive HasTyIncl : Scopes → List (String × CTy) → CExpr → CTy → List String → Prop where
  | unit : HasTyIncl Δ Γ .unit .unit []
  | var : Γ.lookup x = some T → HasTyIncl Δ Γ (.var x) T []
  | use : (c, false) ∈ Δ → HasTyIncl Δ Γ (.use c) (.thunk [c] .unit) []
  | abort : (a, true) ∈ Δ → TyWF Δ T → HasTyIncl Δ Γ (.abort a) T [a]
  | thunk : HasTyIncl Δ Γ e T J → HasTyIncl Δ Γ (.thunk e) (.thunk (capt [] J) T) []
  | thunkFn : HasTyIncl Δ ((x, A) :: Γ) b T J → TyWF Δ A →
      HasTyIncl Δ Γ (.thunkFn x A b) (.thunk (capt [] J) T) []
  | force : HasTyIncl Δ Γ e (.thunk cs T) J → HasTyIncl Δ Γ (.force e) T (J ++ cs)
  | letE : HasTyIncl Δ Γ e1 T1 J1 → HasTyIncl Δ ((x, T1) :: Γ) e2 T2 J2 →
      HasTyIncl Δ Γ (.letE x e1 e2) T2 (J1 ++ J2)
  | pair : HasTyIncl Δ Γ e1 A J1 → HasTyIncl Δ Γ e2 B J2 → HasTyIncl Δ Γ (.pair e1 e2) (.pair A B) (J1 ++ J2)
  | fst : HasTyIncl Δ Γ e (.pair A B) J → HasTyIncl Δ Γ (.fst e) A J
  | snd : HasTyIncl Δ Γ e (.pair A B) J → HasTyIncl Δ Γ (.snd e) B J
  | withS : c ∉ snames Δ → HasTyIncl ((c, false) :: Δ) Γ b T J → TyWF Δ T →
      HasTyIncl Δ Γ (.withS c b) T (J.filter (fun x => decide (x ≠ c)))
  | clause : a ∉ snames Δ → HasTyIncl ((a, true) :: Δ) Γ b T J → TyWF Δ T →
      HasTyIncl Δ Γ (.clause a b) T (capt [a] J)
  | subsume : HasTyIncl Δ Γ e T J → SameShape T U → T.caps ⊆ U.caps →
      TyWF Δ U → HasTyIncl Δ Γ e U J

/-- Every old derivation remains a derivation in the extended judgment. -/
theorem HasTy_incl {Δ Γ e T J} (h : HasTy Δ Γ e T J) : HasTyIncl Δ Γ e T J := by
  induction h <;> solve | constructor! <;> assumption

theorem subsumption_incl {Δ Γ e T U J} (h : HasTy Δ Γ e T J)
    (hs : SameShape T U) (hc : T.caps ⊆ U.caps) (hU : TyWF Δ U) :
    HasTyIncl Δ Γ e U J :=
  .subsume (HasTy_incl h) hs hc hU

theorem escape_free_incl {Δ Γ e T J} (h : HasTyIncl Δ Γ e T J) :
    CtxWF Δ Γ → TyWF Δ T ∧ ∀ c ∈ J, c ∈ snames Δ := by
  induction h with
  | unit => intro _; exact ⟨fun c hc => by simp [CTy.caps] at hc, by simp⟩
  | var hl => intro hc; exact ⟨hc _ (mem_of_lookup hl), by simp⟩
  | use hm =>
    intro _
    refine ⟨fun c hc => ?_, by simp⟩
    simp [CTy.caps] at hc
    subst hc
    exact List.mem_map.mpr ⟨_, hm, rfl⟩
  | abort hm hT =>
    intro _
    refine ⟨hT, fun c hc => ?_⟩
    simp at hc; subst hc
    exact List.mem_map.mpr ⟨_, hm, rfl⟩
  | thunk _ ih =>
    intro hc
    obtain ⟨h1, h2⟩ := ih hc
    refine ⟨fun c hc => ?_, by simp⟩
    simp [CTy.caps] at hc
    rcases hc with hc | hc
    · exact capt_in_scope h2 c hc
    · exact h1 c hc
  | thunkFn _ hA ih =>
    intro hc
    obtain ⟨h1, h2⟩ := ih (by
      intro p hp
      simp at hp
      rcases hp with rfl | hp
      · exact hA
      · exact hc p hp)
    refine ⟨fun c hc => ?_, by simp⟩
    simp [CTy.caps] at hc
    rcases hc with hc | hc
    · exact capt_in_scope h2 c hc
    · exact h1 c hc
  | force _ ih =>
    intro hc
    obtain ⟨h1, h2⟩ := ih hc
    refine ⟨fun c hc => h1 c (by simp [CTy.caps, hc]), fun c hc => ?_⟩
    simp at hc
    rcases hc with hc | hc
    · exact h2 c hc
    · exact h1 c (by simp [CTy.caps, hc])
  | letE _ _ ih1 ih2 =>
    intro hc
    obtain ⟨h1, h1'⟩ := ih1 hc
    obtain ⟨h2, h2'⟩ := ih2 (by
      intro p hp
      simp at hp
      rcases hp with rfl | hp
      · exact h1
      · exact hc p hp)
    refine ⟨h2, fun c hc => ?_⟩
    simp at hc
    rcases hc with hc | hc
    · exact h1' c hc
    · exact h2' c hc
  | pair _ _ ih1 ih2 =>
    intro hc
    obtain ⟨h1, h1'⟩ := ih1 hc
    obtain ⟨h2, h2'⟩ := ih2 hc
    refine ⟨fun c hc => ?_, fun c hc => ?_⟩
    · simp [CTy.caps] at hc
      rcases hc with hc | hc
      · exact h1 c hc
      · exact h2 c hc
    · simp at hc
      rcases hc with hc | hc
      · exact h1' c hc
      · exact h2' c hc
  | fst _ ih =>
    intro hc
    obtain ⟨h1, h2⟩ := ih hc
    exact ⟨fun c hc => h1 c (by simp [CTy.caps, hc]), h2⟩
  | snd _ ih =>
    intro hc
    obtain ⟨h1, h2⟩ := ih hc
    exact ⟨fun c hc => h1 c (by simp [CTy.caps, hc]), h2⟩
  | withS hn _ hT ih =>
    rename_i c _ _ _ _ _ 
    intro hc
    obtain ⟨_, h2⟩ := ih (CtxWF_mono hc)
    refine ⟨hT, fun x hx => ?_⟩
    simp at hx
    obtain ⟨hx1, hx2⟩ := hx
    have := h2 x hx1
    simp [snames] at this ⊢
    rcases this with h | h
    · exact absurd h hx2
    · exact h
  | clause hn _ hT ih =>
    intro hc
    obtain ⟨_, h2⟩ := ih (CtxWF_mono hc)
    refine ⟨hT, fun x hx => ?_⟩
    obtain ⟨hx1, hx2⟩ := mem_capt.mp hx
    have := h2 x hx1
    simp [snames] at this hx2 ⊢
    rcases this with h | h
    · exact absurd h hx2
    · exact h
  | subsume _ _ _ hT ih =>
    intro hc
    exact ⟨hT, (ih hc).2⟩

private def BinderSafe (Δ : Scopes) (e : CExpr) (T : CTy) (J : List String) : Prop :=
  match e with
  | .withS c _ => c ∉ snames Δ ∧ TyWF Δ T
  | .clause a _ => a ∉ snames Δ ∧ TyWF Δ T ∧ a ∉ J
  | _ => True

private theorem binder_safe {Δ Γ e T J} (h : HasTyIncl Δ Γ e T J) :
    BinderSafe Δ e T J := by
  induction h with
  | @subsume Δ Γ e T J U _ _ _ hT ih =>
    cases e <;> simp_all [BinderSafe]
  | withS hn _ hT _ => exact ⟨hn, hT⟩
  | clause hn _ hT _ => exact ⟨hn, hT, fun hm => (mem_capt.mp hm).2 (by simp)⟩
  | _ => trivial

theorem with_result_clean_incl {Δ Γ c b T J}
    (h : HasTyIncl Δ Γ (.withS c b) T J) : c ∉ T.caps := by
  obtain ⟨hn, hT⟩ := binder_safe h
  exact fun hm => hn (hT c hm)

theorem clause_no_abort_escape_incl {Δ Γ a b T J}
    (h : HasTyIncl Δ Γ (.clause a b) T J) : a ∉ T.caps ∧ a ∉ J := by
  obtain ⟨hn, hT, hJ⟩ := binder_safe h
  exact ⟨fun hm => hn (hT a hm), hJ⟩

def FnOkIncl (Δf : Scopes) (x : String) (A R : CTy) (body : CExpr) (J : List String) : Prop :=
  TyWF Δf A ∧ HasTyIncl Δf [(x, A)] body R J

theorem callee_no_foreign_scope_incl {Δf x A R body J}
    (h : FnOkIncl Δf x A R body J) :
    ∀ c, c ∉ snames Δf → c ∉ A.caps ∧ c ∉ R.caps := by
  obtain ⟨hA, hb⟩ := h
  have hR := (escape_free_incl hb (by
    intro p hp
    simp at hp
    subst hp
    exact hA)).1
  exact fun c hc => ⟨fun hm => hc (hA c hm), fun hm => hc (hR c hm)⟩

/-- Hypothetical extension permitting capture erasure inside a with. -/
inductive HasTyNarrow : Scopes → List (String × CTy) → CExpr → CTy → List String → Prop where
  | base : HasTyIncl Δ Γ e T J → HasTyNarrow Δ Γ e T J
  | narrow : HasTyNarrow Δ Γ e T J → SameShape T U → U.caps ⊆ T.caps →
      TyWF Δ U → HasTyNarrow Δ Γ e U J
  | withS : c ∉ snames Δ → HasTyNarrow ((c, false) :: Δ) Γ b T J → TyWF Δ T →
      HasTyNarrow Δ Γ (.withS c b) T (J.filter (fun x => decide (x ≠ c)))

theorem narrowing_allows_escape :
    HasTyNarrow [] [] (.withS "c" (.pair (.use "c") .unit))
      (.pair (.thunk [] .unit) .unit) [] ∧
    ¬ HasTy [] [] (.withS "c" (.pair (.use "c") .unit))
      (.pair (.thunk [] .unit) .unit) [] ∧
    ((.pair (.thunk [] .unit) .unit : CTy).caps ⊆
      (.pair (.thunk ["c"] .unit) .unit : CTy).caps) ∧
    ¬ ((.pair (.thunk ["c"] .unit) .unit : CTy).caps ⊆
      (.pair (.thunk [] .unit) .unit : CTy).caps) := by
  refine ⟨?_, pair_use_escapes (by simp [snames]), by simp [CTy.caps], ?_⟩
  · apply HasTyNarrow.withS (J := []) (by simp [snames])
    · exact HasTyNarrow.narrow
        (.base (.pair (.use (by simp)) .unit))
        (.pair (.thunk .unit) .unit) (by simp [CTy.caps])
        (by intro c hc; simp [CTy.caps] at hc)
    · intro c hc; simp [CTy.caps] at hc
  · simp [CTy.caps, List.subset_def]

theorem union_param_instantiates {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs1 cs2 : List String) (ρ : String → List String) :
    (CTy.thunk [κ] A0).substCaps (instK κ (cs1 ++ cs2) ρ) =
      .thunk (cs1 ++ cs2) (A0.substCaps ρ) :=
  param_instantiates h (cs1 ++ cs2) ρ

theorem call_result_scopes_union {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs1 cs2 : List String) (ρ : String → List String) :
    ∀ c ∈ (R.substCaps (instK κ (cs1 ++ cs2) ρ)).caps,
      c ∈ cs1 ++ cs2 ++ (snames Δf).flatMap ρ := by
  intro c hc
  exact List.mem_append_right _ (call_result_scopes h (cs1 ++ cs2) ρ c hc)

theorem call_result_free_of_union_scopes {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs1 cs2 : List String) (ρ : String → List String)
    (c : String) (hc : c ∈ cs1 ++ cs2) (hρ : c ∉ (snames Δf).flatMap ρ) :
    c ∉ (R.substCaps (instK κ (cs1 ++ cs2) ρ)).caps :=
  call_result_free_of_param_scopes h (cs1 ++ cs2) ρ c hc hρ

end Lumo.Modes
