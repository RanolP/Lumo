import Lumo.Locality
import Lumo.Modes.Order
/-! The locality typing as a mode judgement.

`HasTyM Δ Γ e T J m` is `HasTy Δ Γ e T J` with a locality mode m for the term. Types keep their
capture sets (assignment is equality of capture sets, as in HasTy); m is the mode computed
from the touched set J by the mode algebra (join of the scopes, global = 0). The escape
side conditions of `with` and handler clauses are stated as mode conditions: the result's mode must
lie strictly outside the scope the block opens. -/
namespace Lumo.Modes
open Lumo.Locality

/-- Mode of a type: the join of the scopes its capture sets name. -/
def modeT (Δ : Scopes) (T : CTy) : Nat := setLvl Δ T.caps

inductive HasTyM : Scopes → List (String × CTy) → CExpr → CTy → List String → Nat → Prop where
  | unit : HasTyM Δ Γ .unit .unit [] 0
  | var : Γ.lookup x = some T → HasTyM Δ Γ (.var x) T [] 0
  | use : (c, false) ∈ Δ → HasTyM Δ Γ (.use c) (.thunk [c] .unit) [] 0
  | abort : (a, true) ∈ Δ → TyWF Δ T → HasTyM Δ Γ (.abort a) T [a] (lvlName Δ a)
  | thunk : HasTyM Δ Γ e T J m → HasTyM Δ Γ (.thunk e) (.thunk (capt [] J) T) [] 0
  | thunkFn : HasTyM Δ ((x, A) :: Γ) b T J m → TyWF Δ A →
      HasTyM Δ Γ (.thunkFn x A b) (.thunk (capt [] J) T) [] 0
  | force : HasTyM Δ Γ e (.thunk cs T) J m →
      HasTyM Δ Γ (.force e) T (J ++ cs) (max m (setLvl Δ cs))
  | letE : HasTyM Δ Γ e1 T1 J1 m1 → HasTyM Δ ((x, T1) :: Γ) e2 T2 J2 m2 →
      HasTyM Δ Γ (.letE x e1 e2) T2 (J1 ++ J2) (max m1 m2)
  | pair : HasTyM Δ Γ e1 A J1 m1 → HasTyM Δ Γ e2 B J2 m2 →
      HasTyM Δ Γ (.pair e1 e2) (.pair A B) (J1 ++ J2) (max m1 m2)
  | fst : HasTyM Δ Γ e (.pair A B) J m → HasTyM Δ Γ (.fst e) A J m
  | snd : HasTyM Δ Γ e (.pair A B) J m → HasTyM Δ Γ (.snd e) B J m
  /-- The block's scope is the innermost one; its result must have a mode below it. The result mode is
  recomputed from the remaining set: the body's mode alone does not determine it. -/
  | withS : c ∉ snames Δ → HasTyM ((c, false) :: Δ) Γ b T J m → modeT ((c, false) :: Δ) T ≤ Δ.length →
      HasTyM Δ Γ (.withS c b) T (J.filter (fun x => decide (x ≠ c)))
        (setLvl Δ (J.filter (fun x => decide (x ≠ c))))
  | clause : a ∉ snames Δ → HasTyM ((a, true) :: Δ) Γ b T J m → modeT ((a, true) :: Δ) T ≤ Δ.length →
      HasTyM Δ Γ (.clause a b) T (capt [a] J) (setLvl Δ (capt [a] J))

/-- A type fits below the scope c opens exactly when it does not name c. -/
theorem modeT_le_iff {Δ : Scopes} {c : String} {b : Bool} {T : CTy} :
    modeT ((c, b) :: Δ) T ≤ Δ.length ↔ c ∉ T.caps := by
  unfold modeT
  rw [setLvl_le_iff]
  constructor
  · intro h hm
    have := h c hm
    rw [lvlName_cons_self] at this
    omega
  · intro h n hn
    have hne : c ≠ n := fun e => h (by subst e; exact hn)
    rw [lvlName_cons_ne hne]
    exact lvlName_le Δ n

/-- The mode index of a derivation is the mode of its touched set. -/
theorem HasTyM_mode {Δ Γ e T J m} (h : HasTyM Δ Γ e T J m) : m = setLvl Δ J := by
  induction h with
  | unit => rfl
  | var _ => rfl
  | use _ => rfl
  | abort _ _ => exact (setLvl_singleton _ _).symm
  | thunk _ _ => rfl
  | thunkFn _ _ _ => rfl
  | force _ ih => rw [setLvl_append, ih]
  | letE _ _ ih1 ih2 => rw [setLvl_append, ih1, ih2]
  | pair _ _ ih1 ih2 => rw [setLvl_append, ih1, ih2]
  | fst _ ih => exact ih
  | snd _ ih => exact ih
  | withS _ _ _ _ => rfl
  | clause _ _ _ _ => rfl

theorem HasTyM_mode_le {Δ Γ e T J m} (h : HasTyM Δ Γ e T J m) : m ≤ Δ.length := by
  rw [HasTyM_mode h]; exact setLvl_le _ _

/-- B: the mode judgement is the old typing, for contexts whose types are well scoped. -/
theorem HasTy_of_HasTyM {Δ Γ e T J m} (h : HasTyM Δ Γ e T J m) :
    CtxWF Δ Γ → HasTy Δ Γ e T J := by
  induction h with
  | unit => intro _; exact HasTy.unit
  | var hl => intro _; exact HasTy.var hl
  | use hm => intro _; exact HasTy.use hm
  | abort hm hT => intro _; exact HasTy.abort hm hT
  | thunk _ ih => intro hc; exact HasTy.thunk (ih hc)
  | thunkFn _ hA ih =>
    intro hc
    refine HasTy.thunkFn (ih ?_) hA
    intro p hp
    simp at hp
    rcases hp with rfl | hp
    · exact hA
    · exact hc p hp
  | force _ ih => intro hc; exact HasTy.force (ih hc)
  | letE _ _ ih1 ih2 =>
    intro hc
    have h1 := ih1 hc
    have hT1 := (escape_free h1 hc).1
    refine HasTy.letE h1 (ih2 ?_)
    intro p hp
    simp at hp
    rcases hp with rfl | hp
    · exact hT1
    · exact hc p hp
  | pair _ _ ih1 ih2 => intro hc; exact HasTy.pair (ih1 hc) (ih2 hc)
  | fst _ ih => intro hc; exact HasTy.fst (ih hc)
  | snd _ ih => intro hc; exact HasTy.snd (ih hc)
  | withS hn _ hm ih =>
    rename_i c _ _ _ _ _ _
    intro hc
    have hb := ih (CtxWF_mono hc)
    have hT := (escape_free hb (CtxWF_mono hc)).1
    have hnc : c ∉ _ := modeT_le_iff.mp hm
    refine HasTy.withS hn hb (fun x hx => ?_)
    have := hT x hx
    rcases List.mem_cons.mp this with rfl | h2
    · exact absurd hx hnc
    · exact h2
  | clause hn _ hm ih =>
    rename_i a _ _ _ _ _ _
    intro hc
    have hb := ih (CtxWF_mono hc)
    have hT := (escape_free hb (CtxWF_mono hc)).1
    have hnc : a ∉ _ := modeT_le_iff.mp hm
    refine HasTy.clause hn hb (fun x hx => ?_)
    have := hT x hx
    rcases List.mem_cons.mp this with rfl | h2
    · exact absurd hx hnc
    · exact h2

theorem HasTyM_of_HasTy {Δ Γ e T J} (h : HasTy Δ Γ e T J) :
    CtxWF Δ Γ → HasTyM Δ Γ e T J (setLvl Δ J) := by
  induction h with
  | unit => intro _; exact HasTyM.unit
  | var hl => intro _; exact HasTyM.var hl
  | use hm => intro _; exact HasTyM.use hm
  | abort hm hT => intro _; rw [setLvl_singleton]; exact HasTyM.abort hm hT
  | thunk _ ih => intro hc; exact HasTyM.thunk (ih hc)
  | thunkFn _ hA ih =>
    intro hc
    refine HasTyM.thunkFn (ih ?_) hA
    intro p hp
    simp at hp
    rcases hp with rfl | hp
    · exact hA
    · exact hc p hp
  | force _ ih => intro hc; rw [setLvl_append]; exact HasTyM.force (ih hc)
  | letE h1 _ ih1 ih2 =>
    intro hc
    have hT1 := (escape_free h1 hc).1
    rw [setLvl_append]
    refine HasTyM.letE (ih1 hc) (ih2 ?_)
    intro p hp
    simp at hp
    rcases hp with rfl | hp
    · exact hT1
    · exact hc p hp
  | pair _ _ ih1 ih2 => intro hc; rw [setLvl_append]; exact HasTyM.pair (ih1 hc) (ih2 hc)
  | fst _ ih => intro hc; exact HasTyM.fst (ih hc)
  | snd _ ih => intro hc; exact HasTyM.snd (ih hc)
  | withS hn _ hT ih =>
    intro hc
    refine HasTyM.withS hn (ih (CtxWF_mono hc)) (modeT_le_iff.mpr ?_)
    intro hm; exact hn (by simpa using hT _ hm)
  | clause hn _ hT ih =>
    intro hc
    refine HasTyM.clause hn (ih (CtxWF_mono hc)) (modeT_le_iff.mpr ?_)
    intro hm; exact hn (by simpa using hT _ hm)

theorem hasTy_iff_hasTyM {Δ Γ e T J} (hc : CtxWF Δ Γ) :
    HasTy Δ Γ e T J ↔ HasTyM Δ Γ e T J (setLvl Δ J) :=
  ⟨fun h => HasTyM_of_HasTy h hc, fun h => HasTy_of_HasTyM h hc⟩

/-- Corollary of the equivalence: escape freedom for the mode judgement. -/
theorem escape_freeM {Δ Γ e T J m} (h : HasTyM Δ Γ e T J m) (hc : CtxWF Δ Γ) :
    TyWF Δ T ∧ ∀ c ∈ J, c ∈ snames Δ :=
  escape_free (HasTy_of_HasTyM h hc) hc

/-- Corollary of the equivalence: the scope a with opens cannot show in the with's own type. -/
theorem with_result_cleanM {Δ Γ c b T J m} (h : HasTyM Δ Γ (.withS c b) T J m) (hc : CtxWF Δ Γ) :
    c ∉ T.caps :=
  with_result_clean (HasTy_of_HasTyM h hc)

theorem clause_no_abort_escapeM {Δ Γ a b T J m} (h : HasTyM Δ Γ (.clause a b) T J m) (hc : CtxWF Δ Γ) :
    a ∉ T.caps ∧ a ∉ J :=
  clause_no_abort_escape (HasTy_of_HasTyM h hc)

/-- Mode form of the same fact: a with's result lies strictly outside the opened scope. -/
theorem with_result_mode_outer {Δ Γ c b T J m} (h : HasTyM Δ Γ (.withS c b) T J m) :
    modeT Δ T ≤ Δ.length := by
  cases h with
  | withS _ _ hm =>
    have := modeT_le_iff.mp hm
    unfold modeT
    exact setLvl_le _ _

/-- Why the mode alone is not the judgement: two bodies with the same mode (the opened scope, the innermost)
leave different modes after the with, because the modes of the outer scopes they also touch are lost. -/
theorem mode_not_compositional :
    let Δ : Scopes := [("e", true), ("d", true)]
    setLvl (("c", false) :: Δ) ["c", "d"] = setLvl (("c", false) :: Δ) ["c", "e"] ∧
    setLvl Δ (["c", "d"].filter (fun x => decide (x ≠ "c"))) ≠
      setLvl Δ (["c", "e"].filter (fun x => decide (x ≠ "c"))) := by
  decide

end Lumo.Modes
