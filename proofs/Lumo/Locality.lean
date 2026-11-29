import Lumo.Effects
/-! Locality: layout by name (P1), scope escape freedom (P2), abort (P3). -/
namespace Lumo.Locality
open Lumo.Effects

/-! ## P1: named capability parameters -/

/-- (parameter name, cap instance written in the creator's type parameters). -/
abbrev NParam := String × Inst

def NParam.subst (σ : String → Option Ty) (p : NParam) : NParam := (p.1, p.2.subst σ)

def insKey {α : Type} (k : α → String) (a : α) : List α → List α
  | [] => [a]
  | b :: l => if k a < k b then a :: b :: l else b :: insKey k a l

def sortKey {α : Type} (k : α → String) : List α → List α
  | [] => []
  | a :: l => insKey k a (sortKey k l)

/-- Layout of a named capability parameter set: by parameter name. -/
def layoutP (S : List NParam) : List NParam := sortKey Prod.fst S

/-- Assignable only on set equality (no subset). -/
def AssignP (S T : List NParam) : Prop := ∀ p, p ∈ S ↔ p ∈ T

theorem insKey_map {α : Type} (k : α → String) (f : α → α) (hk : ∀ a, k (f a) = k a) (a : α) :
    ∀ l : List α, insKey k (f a) (l.map f) = (insKey k a l).map f
  | [] => rfl
  | b :: l => by
    by_cases h : k a < k b
    · simp [insKey, hk, h]
    · simp [insKey, hk, h, insKey_map k f hk a l]

theorem sortKey_map {α : Type} (k : α → String) (f : α → α) (hk : ∀ a, k (f a) = k a) :
    ∀ l : List α, sortKey k (l.map f) = (sortKey k l).map f
  | [] => rfl
  | a :: l => by simp [sortKey, sortKey_map k f hk l, insKey_map k f hk]

/-- P1: layout by name commutes with substitution of the cap type arguments; no WF hypothesis. -/
theorem layoutP_subst (σ : String → Option Ty) (S : List NParam) :
    layoutP (S.map (NParam.subst σ)) = (layoutP S).map (NParam.subst σ) :=
  sortKey_map Prod.fst (NParam.subst σ) (fun _ => rfl) S

theorem AssignP_subst (σ : String → Option Ty) {S T : List NParam} (h : AssignP S T) :
    AssignP (S.map (NParam.subst σ)) (T.map (NParam.subst σ)) := by
  intro p
  simp only [List.mem_map]
  constructor
  · rintro ⟨q, hq, rfl⟩; exact ⟨q, (h q).1 hq, rfl⟩
  · rintro ⟨q, hq, rfl⟩; exact ⟨q, (h q).2 hq, rfl⟩

/-- P1: the creator (instantiation σ) and the caller (instantiation τ) lay the set out in the same name order. -/
theorem layout_creator_caller (σ τ : String → Option Ty) (S : List NParam) :
    (layoutP (S.map (NParam.subst σ))).map Prod.fst = (layoutP (S.map (NParam.subst τ))).map Prod.fst := by
  rw [layoutP_subst, layoutP_subst]
  simp [List.map_map, Function.comp_def, NParam.subst]

def sortS (l : List String) : List String := sortKey id l

theorem insKey_perm {α : Type} (k : α → String) (a : α) : ∀ l : List α, (insKey k a l).Perm (a :: l)
  | [] => List.Perm.refl _
  | b :: l => by
    by_cases h : k a < k b
    · simp [insKey, h]
    · simp only [insKey, h, ↓reduceIte]
      exact (List.Perm.cons b (insKey_perm k a l)).trans (List.Perm.swap a b l)

theorem sortKey_perm {α : Type} (k : α → String) : ∀ l : List α, (sortKey k l).Perm l
  | [] => List.Perm.refl _
  | a :: l => (insKey_perm k a _).trans (List.Perm.cons a (sortKey_perm k l))

theorem insKey_pw (a : String) : ∀ l : List String,
    l.Pairwise (fun x y => ¬ y < x) → (insKey id a l).Pairwise (fun x y => ¬ y < x)
  | [], _ => by simp [insKey]
  | b :: l, h => by
    rw [List.pairwise_cons] at h
    obtain ⟨h1, h2⟩ := h
    by_cases hab : a < b
    · simp only [insKey, id, hab, ↓reduceIte]
      rw [List.pairwise_cons, List.pairwise_cons]
      refine ⟨?_, h1, h2⟩
      intro x hx
      simp at hx
      rcases hx with rfl | hx
      · exact Std.not_gt_of_lt hab
      · intro hxa
        exact h1 x hx (Std.lt_trans hxa hab)
    · have ih := insKey_pw a l h2
      simp only [insKey, id, hab, ↓reduceIte] at ih ⊢
      rw [List.pairwise_cons]
      refine ⟨?_, ih⟩
      intro x hx
      have hm := (insKey_perm id a l).mem_iff.mp hx
      simp at hm
      rcases hm with rfl | hm
      · exact hab
      · exact h1 x hm

theorem sortS_pw : ∀ l : List String, (sortS l).Pairwise (fun x y => ¬ y < x)
  | [] => by simp [sortS, sortKey]
  | a :: l => by
    simp only [sortS, sortKey]
    exact insKey_pw a _ (sortS_pw l)

theorem sortS_perm_eq {l1 l2 : List String} (h : l1.Perm l2) : sortS l1 = sortS l2 := by
  apply List.Perm.eq_of_pairwise (le := fun x y => ¬ y < x)
  · intro a b _ _ h1 h2
    rcases Std.lt_trichotomy a b with h | h | h
    · exact absurd h h2
    · exact h
    · exact absurd h h1
  · exact sortS_pw l1
  · exact sortS_pw l2
  · exact ((sortKey_perm id l1).trans h).trans (sortKey_perm id l2).symm

theorem insKey_map_key {α : Type} (k : α → String) (a : α) :
    ∀ l : List α, (insKey k a l).map k = insKey id (k a) (l.map k)
  | [] => rfl
  | b :: l => by
    by_cases h : k a < k b
    · simp [insKey, h]
    · simp [insKey, h, insKey_map_key k a l]

theorem sortKey_map_key {α : Type} (k : α → String) :
    ∀ l : List α, (sortKey k l).map k = sortS (l.map k)
  | [] => rfl
  | a :: l => by
    simp only [sortKey, sortS, List.map]
    rw [insKey_map_key]
    exact congrArg (insKey id (k a)) (sortKey_map_key k l)

/-- Same set of named parameters (names unique) gives the same layout order: assignability fixes the layout. -/
theorem layout_names_of_assign {S T : List NParam} (h : AssignP S T)
    (hS : (S.map Prod.fst).Nodup) (hT : (T.map Prod.fst).Nodup) :
    (layoutP S).map Prod.fst = (layoutP T).map Prod.fst := by
  unfold layoutP
  rw [sortKey_map_key, sortKey_map_key]
  apply sortS_perm_eq
  rw [List.perm_ext_iff_of_nodup hS hT]
  intro n
  simp only [List.mem_map]
  constructor
  · rintro ⟨p, hp, rfl⟩; exact ⟨p, (h p).1 hp, rfl⟩
  · rintro ⟨p, hp, rfl⟩; exact ⟨p, (h p).2 hp, rfl⟩

/-! ## P2/P3: scopes, capability variables, capture sets -/

inductive CTy where
  | unit
  | thunk (cs : List String) (T : CTy)
  | pair (A B : CTy)

def CTy.caps : CTy → List String
  | .unit => []
  | .thunk cs T => cs ++ T.caps
  | .pair A B => A.caps ++ B.caps

/-- Scope context: (capability variable, isAbort). -/
abbrev Scopes := List (String × Bool)
def snames (Δ : Scopes) : List String := Δ.map Prod.fst

/-- A type mentioning a capability variable is formable only where that variable is in scope. -/
def TyWF (Δ : Scopes) (T : CTy) : Prop := ∀ c ∈ T.caps, c ∈ snames Δ

def CtxWF (Δ : Scopes) (Γ : List (String × CTy)) : Prop := ∀ p ∈ Γ, TyWF Δ p.2

inductive CExpr where
  | unit
  | var (x : String)
  | use (c : String)
  | abort (a : String)
  | thunk (e : CExpr)
  | force (e : CExpr)
  | letE (x : String) (e1 e2 : CExpr)
  | pair (e1 e2 : CExpr)
  | fst (e : CExpr)
  | snd (e : CExpr)
  | withS (c : String) (b : CExpr)
  /-- `thunk { fn (x: A) := b }`: a local fn directly under `thunk`. Under a `thunk` it follows the thunk rule. -/
  | thunkFn (x : String) (A : CTy) (b : CExpr)
  | clause (a : String) (b : CExpr)

/-- The one capture rule. A closure body that touches the capability variables J captures them by
value, except the variables the form itself binds (`own`: a handler clause's abort scope; none for a thunk).
Thunk body, local fn directly under thunk, and handler clause all take their capture set from this. -/
def capt (own : List String) (J : List String) : List String :=
  J.filter (fun x => decide (x ∉ own))

theorem mem_capt {own J c} : c ∈ capt own J ↔ c ∈ J ∧ c ∉ own := by simp [capt]

theorem capt_nil (J : List String) : capt [] J = J := by simp [capt]

/-- Whatever scopes the body may touch, its captures are among them: shared by all three capture places. -/
theorem capt_in_scope {Δ : Scopes} {own J} (h : ∀ c ∈ J, c ∈ snames Δ) :
    ∀ c ∈ capt own J, c ∈ snames Δ := fun c hc => h c (mem_capt.mp hc).1

/-- `HasTy Δ Γ e T J`: J is what running e touches; a thunk captures exactly J. -/
inductive HasTy : Scopes → List (String × CTy) → CExpr → CTy → List String → Prop where
  | unit : HasTy Δ Γ .unit .unit []
  | var : Γ.lookup x = some T → HasTy Δ Γ (.var x) T []
  | use : (c, false) ∈ Δ → HasTy Δ Γ (.use c) (.thunk [c] .unit) []
  | abort : (a, true) ∈ Δ → TyWF Δ T → HasTy Δ Γ (.abort a) T [a]
  | thunk : HasTy Δ Γ e T J → HasTy Δ Γ (.thunk e) (.thunk (capt [] J) T) []
  | thunkFn : HasTy Δ ((x, A) :: Γ) b T J → TyWF Δ A →
      HasTy Δ Γ (.thunkFn x A b) (.thunk (capt [] J) T) []
  | force : HasTy Δ Γ e (.thunk cs T) J → HasTy Δ Γ (.force e) T (J ++ cs)
  | letE : HasTy Δ Γ e1 T1 J1 → HasTy Δ ((x, T1) :: Γ) e2 T2 J2 →
      HasTy Δ Γ (.letE x e1 e2) T2 (J1 ++ J2)
  | pair : HasTy Δ Γ e1 A J1 → HasTy Δ Γ e2 B J2 → HasTy Δ Γ (.pair e1 e2) (.pair A B) (J1 ++ J2)
  | fst : HasTy Δ Γ e (.pair A B) J → HasTy Δ Γ (.fst e) A J
  | snd : HasTy Δ Γ e (.pair A B) J → HasTy Δ Γ (.snd e) B J
  | withS : c ∉ snames Δ → HasTy ((c, false) :: Δ) Γ b T J → TyWF Δ T →
      HasTy Δ Γ (.withS c b) T (J.filter (fun x => decide (x ≠ c)))
  | clause : a ∉ snames Δ → HasTy ((a, true) :: Δ) Γ b T J → TyWF Δ T →
      HasTy Δ Γ (.clause a b) T (capt [a] J)

theorem TyWF_mono {Δ : Scopes} {c : String × Bool} {T : CTy} (h : TyWF Δ T) : TyWF (c :: Δ) T :=
  fun x hx => List.mem_cons_of_mem _ (h x hx)

theorem CtxWF_mono {Δ : Scopes} {c : String × Bool} {Γ : List (String × CTy)} (h : CtxWF Δ Γ) :
    CtxWF (c :: Δ) Γ := fun p hp => TyWF_mono (h p hp)

theorem mem_of_lookup : ∀ {Γ : List (String × CTy)} {x : String} {T : CTy}, Γ.lookup x = some T → (x, T) ∈ Γ
  | [], _, _, h => by simp [List.lookup] at h
  | (y, U) :: Γ, x, T, h => by
    simp only [List.lookup] at h
    split at h
    · rename_i hb
      have e := beq_iff_eq.mp hb
      simp at h; subst h; subst e; simp
    · exact List.mem_cons_of_mem _ (mem_of_lookup h)

/-- P2: a well-typed term's type mentions only scopes in scope, and it touches only scopes in scope. -/
theorem escape_free {Δ Γ e T J} (h : HasTy Δ Γ e T J) :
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
/-- Closed terms: nothing bound inside them shows in the type. -/
theorem closed_clean {e T J} (h : HasTy [] [] e T J) : T.caps = [] ∧ J = [] := by
  obtain ⟨h1, h2⟩ := escape_free h (fun p hp => by simp at hp)
  constructor
  · exact List.eq_nil_iff_forall_not_mem.mpr (fun c hc => by simpa [snames] using h1 c hc)
  · exact List.eq_nil_iff_forall_not_mem.mpr (fun c hc => by simpa [snames] using h2 c hc)

/-- The scope a with opens cannot show in the with's own type. -/
theorem with_result_clean {Δ Γ c b T J} (h : HasTy Δ Γ (.withS c b) T J) : c ∉ T.caps := by
  intro hm
  cases h with
  | withS hn _ hT => exact hn (hT c hm)

/-- P3: nothing a handler clause returns mentions its abort scope, and the clause no longer touches it. -/
theorem clause_no_abort_escape {Δ Γ a b T J} (h : HasTy Δ Γ (.clause a b) T J) :
    a ∉ T.caps ∧ a ∉ J := by
  cases h with
  | clause hn _ hT =>
    exact ⟨fun hm => hn (hT a hm), fun hm => (mem_capt.mp hm).2 (by simp)⟩

/-- A global computation: capability requirements Δf, one parameter. -/
def FnOk (Δf : Scopes) (x : String) (A R : CTy) (body : CExpr) (J : List String) : Prop :=
  TyWF Δf A ∧ HasTy Δf [(x, A)] body R J

/-- P2: a callee cannot name the caller's scope, so neither its parameter type nor its result type can mention it. -/
theorem callee_no_foreign_scope {Δf x A R body J} (h : FnOk Δf x A R body J) :
    ∀ c, c ∉ snames Δf → c ∉ A.caps ∧ c ∉ R.caps := by
  obtain ⟨hA, hb⟩ := h
  have hR := (escape_free hb (by
    intro p hp
    simp at hp
    subst hp
    exact hA)).1
  intro c hc
  exact ⟨fun hm => hc (hA c hm), fun hm => hc (hR c hm)⟩

/-- Receiving a thunk local to c and returning it is not typable when c is not the callee's own scope. -/
theorem return_received_rejected (R : CTy) (J : List String) :
    ¬ FnOk [] "x" (.thunk ["c"] .unit) R (.var "x") J := by
  intro ⟨hA, _⟩
  have := hA "c" (by simp [CTy.caps])
  simp [snames] at this

/-- mkFail-shaped: returns a new thunk over its own capability parameter. -/
theorem mkFail_shaped :
    FnOk [("log", false)] "u" .unit (.thunk ["log"] .unit) (.use "log") [] :=
  ⟨fun c hc => by simp [CTy.caps] at hc, HasTy.use (by simp)⟩

/-- Value conversion: packing a local thunk in a pair is thunking; it cannot leave the scope. -/
theorem pair_use_escapes {Δ Γ c T J} (hn : c ∉ snames Δ) :
    ¬ HasTy Δ Γ (.withS c (.pair (.use c) .unit)) T J := by
  intro h
  cases h with
  | withS _ hb hT =>
    cases hb with
    | pair h1 h2 =>
      cases h1 with
      | use hm => exact hn (hT c (by simp [CTy.caps]))

/-- Returning a thunk that holds abort out of the clause is rejected. -/
theorem clause_thunk_abort_rejected {Δ Γ T J} (hn : "a" ∉ snames Δ) :
    ¬ HasTy Δ Γ (.clause "a" (.thunk (.abort "a"))) T J := by
  intro h
  cases h with
  | clause _ hb hT =>
    cases hb with
    | thunk h1 =>
      cases h1 with
      | abort hm _ => exact hn (hT "a" (by simp [CTy.caps, capt]))

/-! ## Capture: thunk body, local fn directly under thunk, handler clause

All three use `capt`. -/

/-- A thunk over a local fn gets exactly the enclosing capability variables the fn body touches
(its capture set), and they are scopes in scope. -/
theorem thunkFn_captures {Δ Γ x A b T J'} (h : HasTy Δ Γ (.thunkFn x A b) T J') :
    ∃ T0 J, HasTy Δ ((x, A) :: Γ) b T0 J ∧ T = .thunk (capt [] J) T0 ∧
      (∀ c, c ∈ (capt [] J) ↔ c ∈ J) := by
  cases h with
  | thunkFn hb _ => exact ⟨_, _, hb, rfl, fun c => by simp [capt_nil]⟩

/-- Same capture set, through the same `capt`, whether the fn sits directly under thunk or is the thunk body itself. -/
theorem thunkFn_same_capture {Δ Γ x A b T J} (hb : HasTy Δ ((x, A) :: Γ) b T J) (hA : TyWF Δ A) :
    HasTy Δ Γ (.thunkFn x A b) (.thunk (capt [] J) T) [] ∧
    HasTy Δ ((x, A) :: Γ) (.thunk b) (.thunk (capt [] J) T) [] :=
  ⟨HasTy.thunkFn hb hA, HasTy.thunk hb⟩

/-- Handler clause: what it touches in the enclosing scope are its captures, via the same `capt` (own = its abort scope). -/
theorem clause_captures {Δ Γ a b T J'} (h : HasTy Δ Γ (.clause a b) T J') :
    ∃ J, HasTy ((a, true) :: Δ) Γ b T J ∧ J' = capt [a] J := by
  cases h with
  | clause _ hb _ => exact ⟨_, hb, rfl⟩

/-- P2 under the unified rule: the captures of a well-typed thunk, local-fn thunk, or clause are in scope. -/
theorem capture_in_scope_thunk {Δ Γ b T J} (h : HasTy Δ Γ b T J) (hc : CtxWF Δ Γ) :
    ∀ c ∈ capt [] J, c ∈ snames Δ := capt_in_scope (escape_free h hc).2

theorem capture_in_scope_clause {Δ Γ a b T J} (h : HasTy ((a, true) :: Δ) Γ b T J)
    (hΓ : CtxWF ((a, true) :: Δ) Γ) :
    ∀ c ∈ capt [a] J, c ∈ snames ((a, true) :: Δ) := capt_in_scope (escape_free h hΓ).2

/-- The spec example: a local fn under thunk using `add` has capture set {add}. -/
theorem thunkFn_example :
    HasTy [("add", false)] [] (.thunkFn "x" .unit (.force (.use "add"))) (.thunk ["add"] .unit) [] :=
  HasTy.thunkFn (HasTy.force (HasTy.use (by simp))) (fun c hc => by simp [CTy.caps] at hc)

/-- A thunk over a local fn cannot return out of the clause when it captures the abort scope. -/
theorem clause_thunkFn_abort_rejected {Δ Γ T J} (hn : "a" ∉ snames Δ) :
    ¬ HasTy Δ Γ (.clause "a" (.thunkFn "x" .unit (.abort "a"))) T J := by
  intro h
  cases h with
  | clause _ hb hT =>
    cases hb with
    | thunkFn h1 _ =>
      cases h1 with
      | abort hm _ => exact hn (hT "a" (by simp [CTy.caps, capt]))

/-- A local thunk inside the clause may abort, as long as it is forced inside. -/
theorem clause_force_abort_ok :
    HasTy [] [] (.clause "a" (.force (.thunk (.abort "a")))) .unit [] :=
  HasTy.clause (by simp [snames])
    (HasTy.force (HasTy.thunk (HasTy.abort (by simp) (fun c hc => by simp [CTy.caps] at hc))))
    (fun c hc => by simp [CTy.caps] at hc)

/-! Contrast with spelling-keyed unnamed entries (Effects.lean): the same two entries named
a, b keep their order under both instantiations. -/
def S1N : List NParam := [("a", pr vT tI), ("b", pr vU tS)]

theorem named_layout_stable :
    (layoutP (S1N.map (NParam.subst σ1))).map Prod.fst = ["a", "b"] ∧
    (layoutP (S1N.map (NParam.subst σ2))).map Prod.fst = ["a", "b"] := by
  constructor <;> decide

/-! ## Received-but-not-returned: the call scope κ

A callee's thunk parameter is captured at an anonymous call scope κ, bound by the call like a
withS scope. κ is not in Δf, so the result type, which must be formable in Δf, cannot mention it. -/

def CTy.substCaps (ρ : String → List String) : CTy → CTy
  | .unit => .unit
  | .thunk cs T => .thunk (cs.flatMap ρ) (T.substCaps ρ)
  | .pair A B => .pair (A.substCaps ρ) (B.substCaps ρ)

theorem substCaps_caps (ρ : String → List String) : ∀ T : CTy,
    (T.substCaps ρ).caps = T.caps.flatMap ρ
  | .unit => rfl
  | .thunk cs T => by simp [CTy.substCaps, CTy.caps, substCaps_caps ρ T, List.flatMap_append]
  | .pair A B => by simp [CTy.substCaps, CTy.caps, substCaps_caps ρ A, substCaps_caps ρ B, List.flatMap_append]

theorem flatMap_congr' (ρ ρ' : String → List String) : ∀ cs : List String,
    (∀ n ∈ cs, ρ n = ρ' n) → cs.flatMap ρ = cs.flatMap ρ'
  | [], _ => rfl
  | n :: cs, h => by
    simp [List.flatMap_cons, h n (by simp), flatMap_congr' ρ ρ' cs (fun m hm => h m (by simp [hm]))]

theorem substCaps_congr (ρ ρ' : String → List String) : ∀ T : CTy,
    (∀ n ∈ T.caps, ρ n = ρ' n) → T.substCaps ρ = T.substCaps ρ'
  | .unit, _ => rfl
  | .thunk cs T, h => by
    have h1 : cs.flatMap ρ = cs.flatMap ρ' :=
      flatMap_congr' ρ ρ' _ (fun n hn => h n (by simp [CTy.caps, hn]))
    simp only [CTy.substCaps, h1, substCaps_congr ρ ρ' T (fun n hn => h n (by simp [CTy.caps, hn]))]
  | .pair A B, h => by
    simp only [CTy.substCaps,
      substCaps_congr ρ ρ' A (fun n hn => h n (by simp [CTy.caps, hn])),
      substCaps_congr ρ ρ' B (fun n hn => h n (by simp [CTy.caps, hn]))]

/-- Callee with a thunk parameter whose capture set is the call scope κ. The body is typed with κ
in scope; the result, like a withS result, must be formable outside it. -/
def FnOkK (Δf : Scopes) (x κ : String) (A0 R : CTy) (body : CExpr) : Prop :=
  κ ∉ snames Δf ∧ TyWF Δf A0 ∧ TyWF Δf R ∧
  ∃ J, HasTy ((κ, false) :: Δf) [(x, .thunk [κ] A0)] body R J

/-- (a) Forcing the received thunk inside the body is typable. -/
theorem force_param_ok {Δf : Scopes} {κ : String} {A0 : CTy} (hκ : κ ∉ snames Δf) (hA : TyWF Δf A0) :
    FnOkK Δf "x" κ A0 A0 (.force (.var "x")) :=
  ⟨hκ, hA, hA, [] ++ [κ],
    HasTy.force (HasTy.var (by simp [List.lookup]))⟩

/-- No FnOkK body returns a type mentioning the call scope. -/
theorem fnk_result_free {Δf x κ A0 R body} (h : FnOkK Δf x κ A0 R body) : κ ∉ R.caps :=
  fun hm => h.1 (h.2.2.1 κ hm)

/-- (b) Returning the received thunk is rejected. -/
theorem return_param_rejected {Δf : Scopes} {x κ : String} {A0 : CTy} :
    ¬ FnOkK Δf x κ A0 (.thunk [κ] A0) (.var x) :=
  fun h => fnk_result_free h (by simp [CTy.caps])

/-- (b) Packing the received thunk in a pair and returning it is rejected too. -/
theorem return_pair_param_rejected {Δf : Scopes} {x κ : String} {A0 : CTy} :
    ¬ FnOkK Δf x κ A0 (.pair (.thunk [κ] A0) .unit) (.pair (.var x) .unit) :=
  fun h => fnk_result_free h (by simp [CTy.caps])

/-- (c) The call instantiates κ with the caller's capture set cs, whatever it is, and Δf's scopes by ρ. -/
def instK (κ : String) (cs : List String) (ρ : String → List String) : String → List String :=
  fun n => if n = κ then cs else ρ n

theorem param_instantiates {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs : List String) (ρ : String → List String) :
    (CTy.thunk [κ] A0).substCaps (instK κ cs ρ) = .thunk cs (A0.substCaps ρ) := by
  have hA := h.2.1
  simp only [CTy.substCaps, instK, List.flatMap_cons, List.flatMap_nil, ↓reduceIte, List.append_nil]
  congr 1
  apply substCaps_congr
  intro n hn
  have : n ≠ κ := fun e => h.1 (e ▸ hA n hn)
  simp [instK, this]

/-- (c) At a call, the result type's scopes are exactly the images under ρ of the scopes in Δf.
A caller scope that enters only through the received thunk (cs) shows up in the result only if ρ also supplies it. -/
theorem call_result_scopes {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs : List String) (ρ : String → List String) :
    ∀ c ∈ (R.substCaps (instK κ cs ρ)).caps, c ∈ (snames Δf).flatMap ρ := by
  intro c hc
  rw [substCaps_caps] at hc
  simp only [List.mem_flatMap] at hc ⊢
  obtain ⟨n, hn, hcn⟩ := hc
  have hnΔ := h.2.2.1 n hn
  have : n ≠ κ := fun e => h.1 (e ▸ hnΔ)
  exact ⟨n, hnΔ, by simpa [instK, this] using hcn⟩

theorem call_result_free_of_param_scopes {Δf : Scopes} {x κ : String} {A0 R : CTy} {body}
    (h : FnOkK Δf x κ A0 R body) (cs : List String) (ρ : String → List String) (c : String)
    (_hc : c ∈ cs) (hρ : c ∉ (snames Δf).flatMap ρ) : c ∉ (R.substCaps (instK κ cs ρ)).caps :=
  fun hm => hρ (call_result_scopes h cs ρ c hm)

end Lumo.Locality
