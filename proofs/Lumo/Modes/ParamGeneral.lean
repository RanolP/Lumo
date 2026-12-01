/-! Function parameter contravariance on the remaining axes: unions, integer-literal widening,
abort flags and effect sets. The locality axis is `Contravariance.lean`; this model abstracts atoms
(a preorder with a monotone semantics) and adds `union` and `fn P E ab r`. -/
namespace Lumo.Modes.PG

/-- Atoms with a preorder and a monotone semantics over atom values. -/
structure AtomSys where
  Atom : Type
  AVal : Type
  le : Atom → Atom → Prop
  semA : Atom → AVal → Prop
  le_refl : ∀ a, le a a
  le_trans : ∀ {a b c}, le a b → le b c → le a c
  mono : ∀ {a b v}, le a b → semA a v → semA b v

/-- `fn P E ab r`: parameter `P`, effect set `E`, abort flag `ab` (`fn!`), result `r`. -/
inductive Ty (A : Type) where
  | atom : A → Ty A
  | union : Ty A → Ty A → Ty A
  | fn : Ty A → List String → Bool → Ty A → Ty A

/-- Parameters contravariant, results covariant, effects included, abort flag monotone. -/
inductive Sub {A : Type} (le : A → A → Prop) : Ty A → Ty A → Prop where
  | atom {a b} : le a b → Sub le (.atom a) (.atom b)
  | unionL {S S' T} : Sub le S T → Sub le S' T → Sub le (.union S S') T
  | unionR₁ {S T T'} : Sub le S T → Sub le S (.union T T')
  | unionR₂ {S T T'} : Sub le S T' → Sub le S (.union T T')
  | fn {P Q r1 r2 E1 E2 a1 a2} : Sub le Q P → Sub le r1 r2 → E1 ⊆ E2 → (a1 = true → a2 = true) →
      Sub le (.fn P E1 a1 r1) (.fn Q E2 a2 r2)

/-- The old rule: parameters compared invariantly (both directions). -/
inductive SubInv {A : Type} (le : A → A → Prop) : Ty A → Ty A → Prop where
  | atom {a b} : le a b → SubInv le (.atom a) (.atom b)
  | unionL {S S' T} : SubInv le S T → SubInv le S' T → SubInv le (.union S S') T
  | unionR₁ {S T T'} : SubInv le S T → SubInv le S (.union T T')
  | unionR₂ {S T T'} : SubInv le S T' → SubInv le S (.union T T')
  | fn {P Q r1 r2 E1 E2 a1 a2} : SubInv le Q P → SubInv le P Q → SubInv le r1 r2 → E1 ⊆ E2 →
      (a1 = true → a2 = true) → SubInv le (.fn P E1 a1 r1) (.fn Q E2 a2 r2)

/-- A function value is a finite graph of samples plus the effects it performs and whether it aborts. -/
inductive Val (V : Type) where
  | atom : V → Val V
  | fn : List (Val V × Val V) → List String → Bool → Val V

def Sem (S : AtomSys) : Ty S.Atom → Val S.AVal → Prop
  | .atom a, .atom x => S.semA a x
  | .union s t, v => Sem S s v ∨ Sem S t v
  | .fn P E ab r, .fn g eff a =>
      eff ⊆ E ∧ (a = true → ab = true) ∧ ∀ p ∈ g, Sem S P p.1 → Sem S r p.2
  | _, _ => False

theorem sub_sound (S : AtomSys) {T U : Ty S.Atom} (h : Sub S.le T U) :
    ∀ v, Sem S T v → Sem S U v := by
  induction h with
  | atom hle =>
    intro v hv
    cases v with
    | atom x => exact S.mono hle hv
    | fn _ _ _ => exact hv.elim
  | unionL _ _ ih1 ih2 =>
    intro v hv
    rcases hv with h | h
    · exact ih1 v h
    · exact ih2 v h
  | unionR₁ _ ih => intro v hv; exact Or.inl (ih v hv)
  | unionR₂ _ ih => intro v hv; exact Or.inr (ih v hv)
  | fn _ _ hE hab ihQP ihr =>
    intro v hv
    cases v with
    | atom _ => exact hv.elim
    | fn g eff a =>
      obtain ⟨h1, h2, h3⟩ := hv
      exact ⟨fun x hx => hE (h1 hx), fun ha => hab (h2 ha), fun p hp hq => ihr _ (h3 p hp (ihQP _ hq))⟩

theorem sub_refl {A : Type} (le : A → A → Prop) (hr : ∀ a, le a a) (T : Ty A) : Sub le T T := by
  induction T with
  | atom a => exact .atom (hr a)
  | union s t ihs iht => exact .unionL (.unionR₁ ihs) (.unionR₂ iht)
  | fn P E ab r ihP ihr => exact .fn ihP ihr (fun _ h => h) (fun h => h)

def Ty.size {A : Type} : Ty A → Nat
  | .atom _ => 1
  | .union s t => s.size + t.size + 1
  | .fn P _ _ r => P.size + r.size + 1

theorem sub_trans_aux {A : Type} (le : A → A → Prop) (ht : ∀ {a b c}, le a b → le b c → le a c) :
    ∀ n : Nat, ∀ S T U : Ty A, S.size + T.size + U.size < n → Sub le S T → Sub le T U → Sub le S U := by
  intro n
  induction n with
  | zero => intro S T U hn; omega
  | succ n ih =>
    intro S T U hn h1 h2
    cases h2 with
    | unionR₁ h => exact .unionR₁ (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1 h)
    | unionR₂ h => exact .unionR₂ (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1 h)
    | atom hb =>
      cases h1 with
      | atom ha => exact .atom (ht ha hb)
      | unionL h1a h1b =>
        exact .unionL (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1a (.atom hb))
          (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1b (.atom hb))
    | unionL h2a h2b =>
      cases h1 with
      | unionL h1a h1b =>
        exact .unionL (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1a (.unionL h2a h2b))
          (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1b (.unionL h2a h2b))
      | unionR₁ h => exact ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h h2a
      | unionR₂ h => exact ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h h2b
    | fn hQ hr hE hab =>
      cases h1 with
      | unionL h1a h1b =>
        exact .unionL (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1a (.fn hQ hr hE hab))
          (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) h1b (.fn hQ hr hE hab))
      | fn hP hr' hE' hab' =>
        exact .fn (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) hQ hP)
          (ih _ _ _ (by simp only [Ty.size] at hn ⊢; omega) hr' hr)
          (List.Subset.trans hE' hE) (fun h => hab (hab' h))

theorem sub_trans {A : Type} (le : A → A → Prop) (ht : ∀ {a b c}, le a b → le b c → le a c)
    {S T U : Ty A} (h1 : Sub le S T) (h2 : Sub le T U) : Sub le S U :=
  sub_trans_aux le ht _ S T U (Nat.lt_succ_self _) h1 h2

theorem inv_sub {A : Type} {le : A → A → Prop} {S T : Ty A} (h : SubInv le S T) : Sub le S T := by
  induction h with
  | atom h => exact .atom h
  | unionL _ _ ih1 ih2 => exact .unionL ih1 ih2
  | unionR₁ _ ih => exact .unionR₁ ih
  | unionR₂ _ ih => exact .unionR₂ ih
  | fn _ _ _ hE hab ih _ ihr => exact .fn ih ihr hE hab

/-! ## Integer widening as an atom instance -/

inductive IntA where
  | lit : Nat → IntA
  | i64 : IntA

def IntA.le : IntA → IntA → Prop
  | .lit n, .lit m => n = m
  | .lit _, .i64 => True
  | .i64, .i64 => True
  | .i64, .lit _ => False

def IntA.sem : IntA → Nat → Prop
  | .lit n, v => v = n
  | .i64, _ => True

def intSys : AtomSys where
  Atom := IntA
  AVal := Nat
  le := IntA.le
  semA := IntA.sem
  le_refl := by intro a; cases a <;> simp [IntA.le]
  le_trans := by
    intro a b c; cases a <;> cases b <;> cases c <;> simp [IntA.le] <;> intro h1 h2 <;> omega
  mono := by
    intro a b v; cases a <;> cases b <;> simp [IntA.le, IntA.sem] <;> intro h1 h2 <;> omega

abbrev ITy := Ty IntA
abbrev lit (n : Nat) : ITy := .atom (.lit n)
abbrev i64 : ITy := .atom .i64
abbrev F (P : ITy) (E : List String) (ab : Bool) : ITy := .fn P E ab i64

private theorem le_lit (n : Nat) : IntA.le (.lit n) (.lit n) := rfl

/-- union parameter -/
theorem union_flip :
    Sub IntA.le (F (.union (lit 1) (lit 2)) [] false) (F (lit 1) [] false) ∧
    ¬ Sub IntA.le (F (lit 1) [] false) (F (.union (lit 1) (lit 2)) [] false) := by
  refine ⟨.fn (.unionR₁ (.atom (le_lit 1))) (.atom trivial) (fun _ h => h) (fun h => h), ?_⟩
  intro h
  cases h with
  | fn hQ _ _ _ =>
    cases hQ with
    | unionL _ h2 =>
      cases h2 with
      | atom h => exact absurd h (by simp [IntA.le])

/-- integer widening: `fn (i64)` accepts what `fn (lit 5)` accepts -/
theorem int_flip :
    Sub IntA.le (F i64 [] false) (F (lit 5) [] false) ∧
    ¬ Sub IntA.le (F (lit 5) [] false) (F i64 [] false) := by
  refine ⟨.fn (.atom trivial) (.atom trivial) (fun _ h => h) (fun h => h), ?_⟩
  intro h
  cases h with
  | fn hQ _ _ _ =>
    cases hQ with
    | atom h => exact h

/-- abort: a function taking a `fn!` parameter is usable where a function taking a plain `fn` parameter is expected -/
theorem abort_flip :
    Sub IntA.le (F (F i64 [] true) [] false) (F (F i64 [] false) [] false) ∧
    ¬ Sub IntA.le (F (F i64 [] false) [] false) (F (F i64 [] true) [] false) := by
  refine ⟨.fn (.fn (.atom trivial) (.atom trivial) (fun _ h => h) (fun h => by cases h))
    (.atom trivial) (fun _ h => h) (fun h => h), ?_⟩
  intro h
  cases h with
  | fn hQ _ _ _ =>
    cases hQ with
    | fn _ _ _ hab => exact absurd (hab rfl) (by decide)

/-- effects: a function taking an effectful parameter is usable where one taking a pure parameter is expected -/
theorem effect_flip :
    Sub IntA.le (F (F i64 ["io"] false) [] false) (F (F i64 [] false) [] false) ∧
    ¬ Sub IntA.le (F (F i64 [] false) [] false) (F (F i64 ["io"] false) [] false) := by
  refine ⟨.fn (.fn (.atom trivial) (.atom trivial) (fun _ h => nomatch h) (fun h => h))
    (.atom trivial) (fun _ h => h) (fun h => h), ?_⟩
  intro h
  cases h with
  | fn hQ _ _ _ =>
    cases hQ with
    | fn _ _ hE _ => exact absurd (hE (List.mem_singleton_self "io")) (by simp)

theorem invariance_rejects :
    ¬ SubInv IntA.le (F (.union (lit 1) (lit 2)) [] false) (F (lit 1) [] false) ∧
    ¬ SubInv IntA.le (F i64 [] false) (F (lit 5) [] false) ∧
    ¬ SubInv IntA.le (F (F i64 [] true) [] false) (F (F i64 [] false) [] false) ∧
    ¬ SubInv IntA.le (F (F i64 ["io"] false) [] false) (F (F i64 [] false) [] false) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro h
    cases h with
    | fn _ hPQ _ _ _ =>
      cases hPQ with
      | unionL _ h2 =>
        cases h2 with
        | atom h => exact absurd h (by simp [IntA.le])
  · intro h
    cases h with
    | fn _ hPQ _ _ _ =>
      cases hPQ with
      | atom h => exact h
  · intro h
    cases h with
    | fn _ hPQ _ _ _ =>
      cases hPQ with
      | fn _ _ _ _ hab => exact absurd (hab rfl) (by decide)
  · intro h
    cases h with
    | fn _ hPQ _ _ _ =>
      cases hPQ with
      | fn _ _ _ hE _ => exact absurd (hE (List.mem_singleton_self "io")) (by simp)

end Lumo.Modes.PG
