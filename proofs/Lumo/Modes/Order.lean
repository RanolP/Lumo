import Lumo.Locality
/-! Locality axis: the scope chain read as a mode lattice.

A mode over the scopes visible at a program point is a depth counted from the outermost scope:
0 is global (unrestricted), the innermost visible scope has depth Δ.length. -/
namespace Lumo.Modes
open Lumo.Locality

/-- Depth of the scope a capability variable names; the innermost scope with that name wins; 0 if none. -/
def lvlName : Scopes → String → Nat
  | [], _ => 0
  | (c, _) :: Δ, n => if c = n then Δ.length + 1 else lvlName Δ n

theorem lvlName_le : ∀ (Δ : Scopes) (n : String), lvlName Δ n ≤ Δ.length
  | [], _ => by simp [lvlName]
  | (c, _) :: Δ, n => by
    simp only [lvlName, List.length_cons]
    split
    · omega
    · have := lvlName_le Δ n
      omega

theorem lvlName_pos : ∀ (Δ : Scopes) (n : String), n ∈ snames Δ → 0 < lvlName Δ n
  | [], _, h => by simp [snames] at h
  | (c, _) :: Δ, n, h => by
    simp only [lvlName]
    split
    · omega
    · rename_i hne
      have h' : n ∈ snames Δ := by
        simp [snames] at h ⊢
        rcases h with h | h
        · exact absurd h.symm hne
        · exact h
      exact lvlName_pos Δ n h'

theorem mem_snames_cons {n h : String} {b : Bool} {Δ : Scopes} :
    n ∈ snames ((h, b) :: Δ) ↔ n = h ∨ n ∈ snames Δ := by
  show n ∈ h :: snames Δ ↔ _
  exact List.mem_cons

theorem lvlName_cons_ne {Δ : Scopes} {c n : String} {b : Bool} (h : c ≠ n) :
    lvlName ((c, b) :: Δ) n = lvlName Δ n := by simp [lvlName, h]

theorem lvlName_cons_self {Δ : Scopes} {c : String} {b : Bool} :
    lvlName ((c, b) :: Δ) c = Δ.length + 1 := by simp [lvlName]

theorem lvlName_append_of_not_mem : ∀ (pre rest : Scopes) (n : String),
    n ∉ snames pre → lvlName (pre ++ rest) n = lvlName rest n
  | [], _, _, _ => rfl
  | (c, b) :: pre, rest, n, h => by
    have hne : c ≠ n := by
      intro e; subst e; simp [snames] at h
    have h' : n ∉ snames pre := by
      intro hm; apply h; simp [snames] at hm ⊢; exact Or.inr hm
    rw [List.cons_append, lvlName_cons_ne hne]
    exact lvlName_append_of_not_mem pre rest n h'

/-- A locality mode at a program point whose visible scopes are Δ. -/
structure Loc (Δ : Scopes) where
  lvl : Nat
  le : lvl ≤ Δ.length

namespace Loc
variable {Δ : Scopes}

theorem ext {a b : Loc Δ} (h : a.lvl = b.lvl) : a = b := by
  cases a; cases b; simp only at h; subst h; rfl

/-- Global: usable anywhere. -/
def global : Loc Δ := ⟨0, Nat.zero_le _⟩

/-- Local to the scope a capability variable names. -/
def ofName (Δ : Scopes) (n : String) : Loc Δ := ⟨lvlName Δ n, lvlName_le Δ n⟩

/-- Sub-moding: `a ≤ b` when a value of mode a may be used where mode b is allowed
(global anywhere; local to an outer scope where an inner scope is allowed). -/
def Sub (a b : Loc Δ) : Prop := a.lvl ≤ b.lvl

/-- Most permissive mode below both: the outer of the two. -/
def meet (a b : Loc Δ) : Loc Δ := ⟨min a.lvl b.lvl, Nat.le_trans (Nat.min_le_left _ _) a.le⟩

/-- Least mode above both: the inner of the two. Combining captured scopes is this. -/
def join (a b : Loc Δ) : Loc Δ := ⟨max a.lvl b.lvl, Nat.max_le.mpr ⟨a.le, b.le⟩⟩

theorem sub_refl (a : Loc Δ) : Sub a a := Nat.le_refl _
theorem sub_trans {a b c : Loc Δ} (h1 : Sub a b) (h2 : Sub b c) : Sub a c := Nat.le_trans h1 h2
theorem sub_antisymm {a b : Loc Δ} (h1 : Sub a b) (h2 : Sub b a) : a = b := ext (Nat.le_antisymm h1 h2)
theorem sub_total (a b : Loc Δ) : Sub a b ∨ Sub b a := Nat.le_total _ _
theorem global_sub (a : Loc Δ) : Sub global a := Nat.zero_le _

theorem meet_sub_left (a b : Loc Δ) : Sub (meet a b) a := Nat.min_le_left _ _
theorem meet_sub_right (a b : Loc Δ) : Sub (meet a b) b := Nat.min_le_right _ _
theorem sub_meet {x a b : Loc Δ} (h1 : Sub x a) (h2 : Sub x b) : Sub x (meet a b) := Nat.le_min.mpr ⟨h1, h2⟩
theorem left_sub_join (a b : Loc Δ) : Sub a (join a b) := Nat.le_max_left _ _
theorem right_sub_join (a b : Loc Δ) : Sub b (join a b) := Nat.le_max_right _ _
theorem join_sub {x a b : Loc Δ} (h1 : Sub a x) (h2 : Sub b x) : Sub (join a b) x := Nat.max_le.mpr ⟨h1, h2⟩

/-- meet is the greatest lower bound. -/
theorem meet_isGlb (a b : Loc Δ) :
    Sub (meet a b) a ∧ Sub (meet a b) b ∧ ∀ x, Sub x a → Sub x b → Sub x (meet a b) :=
  ⟨meet_sub_left a b, meet_sub_right a b, fun _ h1 h2 => sub_meet h1 h2⟩

/-- join is the least upper bound. -/
theorem join_isLub (a b : Loc Δ) :
    Sub a (join a b) ∧ Sub b (join a b) ∧ ∀ x, Sub a x → Sub b x → Sub (join a b) x :=
  ⟨left_sub_join a b, right_sub_join a b, fun _ h1 h2 => join_sub h1 h2⟩

/-- The same order read by restriction (a is at least as restrictive as b when b may be used where a is allowed):
the dual order, in which join is the greatest lower bound. -/
def Restricts (a b : Loc Δ) : Prop := Sub b a

theorem join_isGlb_restricts (a b : Loc Δ) :
    Restricts (join a b) a ∧ Restricts (join a b) b ∧ ∀ x, Restricts x a → Restricts x b → Restricts x (join a b) :=
  ⟨left_sub_join a b, right_sub_join a b, fun _ h1 h2 => join_sub h1 h2⟩

end Loc

/-! ### The visible scopes form a chain -/

theorem scope_sub_total (Δ : Scopes) (c d : String) :
    Loc.Sub (Loc.ofName Δ c) (Loc.ofName Δ d) ∨ Loc.Sub (Loc.ofName Δ d) (Loc.ofName Δ c) :=
  Loc.sub_total _ _

/-- Distinct scopes of a context with unique scope names have distinct modes, so on scopes Sub is a total partial order. -/
theorem lvlName_inj : ∀ (Δ : Scopes), (snames Δ).Nodup → ∀ c d, c ∈ snames Δ → d ∈ snames Δ →
    lvlName Δ c = lvlName Δ d → c = d
  | [], _, c, _, hc, _, _ => by simp [snames] at hc
  | (h, b) :: Δ, hnd, c, d, hc, hd, heq => by
    have hnd' : h ∉ snames Δ ∧ (snames Δ).Nodup := by
      simpa [snames] using hnd
    obtain ⟨hh, hnd2⟩ := hnd'
    by_cases hch : h = c <;> by_cases hdh : h = d
    · subst hch; subst hdh; rfl
    · subst hch
      have hd' : d ∈ snames Δ := by
        rcases mem_snames_cons.mp hd with hd | hd
        · exact absurd hd.symm hdh
        · exact hd
      have := lvlName_le Δ d
      simp [lvlName, hdh] at heq
      omega
    · subst hdh
      have hc' : c ∈ snames Δ := by
        rcases mem_snames_cons.mp hc with hc | hc
        · exact absurd hc.symm hch
        · exact hc
      have := lvlName_le Δ c
      simp [lvlName, hch] at heq
      omega
    · have hc' : c ∈ snames Δ := by
        rcases mem_snames_cons.mp hc with hc | hc
        · exact absurd hc.symm hch
        · exact hc
      have hd' : d ∈ snames Δ := by
        rcases mem_snames_cons.mp hd with hd | hd
        · exact absurd hd.symm hdh
        · exact hd
      rw [lvlName_cons_ne hch, lvlName_cons_ne hdh] at heq
      exact lvlName_inj Δ hnd2 c d hc' hd' heq

theorem scope_sub_antisymm {Δ : Scopes} (hnd : (snames Δ).Nodup) {c d : String}
    (hc : c ∈ snames Δ) (hd : d ∈ snames Δ)
    (h1 : Loc.Sub (Loc.ofName Δ c) (Loc.ofName Δ d)) (h2 : Loc.Sub (Loc.ofName Δ d) (Loc.ofName Δ c)) : c = d :=
  lvlName_inj Δ hnd c d hc hd (Nat.le_antisymm h1 h2)

/-- A scope outside d (further from the innermost end of the chain) has a mode usable wherever d's is allowed. -/
theorem outer_scope_sub_inner {pre rest : Scopes} {d c : String} {b : Bool}
    (hd : d ∉ snames pre) (hc : c ∉ snames pre) (_hcr : c ∈ snames rest) :
    Loc.Sub (Loc.ofName (pre ++ (d, b) :: rest) c) (Loc.ofName (pre ++ (d, b) :: rest) d) := by
  show lvlName (pre ++ (d, b) :: rest) c ≤ lvlName (pre ++ (d, b) :: rest) d
  rw [lvlName_append_of_not_mem _ _ _ hc, lvlName_append_of_not_mem _ _ _ hd, lvlName_cons_self]
  have := lvlName_le ((d, b) :: rest) c
  simpa using this

/-! ### Mode of a capture set -/

/-- Mode of a capture set: the join of the modes of its scopes (global when empty). -/
def setLvl (Δ : Scopes) : List String → Nat
  | [] => 0
  | n :: cs => max (lvlName Δ n) (setLvl Δ cs)

theorem setLvl_le : ∀ (Δ : Scopes) (cs : List String), setLvl Δ cs ≤ Δ.length
  | _, [] => Nat.zero_le _
  | Δ, n :: cs => Nat.max_le.mpr ⟨lvlName_le Δ n, setLvl_le Δ cs⟩

theorem setLvl_append (Δ : Scopes) : ∀ cs ds : List String,
    setLvl Δ (cs ++ ds) = max (setLvl Δ cs) (setLvl Δ ds)
  | [], ds => by simp [setLvl]
  | n :: cs, ds => by
    simp only [List.cons_append, setLvl, setLvl_append Δ cs ds]
    omega

theorem setLvl_singleton (Δ : Scopes) (a : String) : setLvl Δ [a] = lvlName Δ a := by simp [setLvl]

theorem lvl_le_setLvl (Δ : Scopes) : ∀ {cs : List String} {n : String}, n ∈ cs → lvlName Δ n ≤ setLvl Δ cs
  | m :: cs, n, h => by
    simp only [setLvl]
    simp at h
    rcases h with rfl | h
    · exact Nat.le_max_left _ _
    · exact Nat.le_trans (lvl_le_setLvl Δ h) (Nat.le_max_right _ _)

theorem setLvl_le_iff (Δ : Scopes) (k : Nat) : ∀ cs : List String,
    setLvl Δ cs ≤ k ↔ ∀ n ∈ cs, lvlName Δ n ≤ k
  | [] => by simp [setLvl]
  | n :: cs => by
    simp only [setLvl, Nat.max_le, setLvl_le_iff Δ k cs]
    simp

theorem setLvl_congr {Δ Δ' : Scopes} : ∀ {cs : List String},
    (∀ n ∈ cs, lvlName Δ n = lvlName Δ' n) → setLvl Δ cs = setLvl Δ' cs
  | [], _ => rfl
  | n :: cs, h => by
    simp only [setLvl]
    rw [h n (by simp), setLvl_congr (fun m hm => h m (by simp [hm]))]

/-- The mode of a capture set as a mode value. -/
def Loc.ofSet (Δ : Scopes) (cs : List String) : Loc Δ := ⟨setLvl Δ cs, setLvl_le Δ cs⟩

/-- Join of a list of modes; global for the empty list. -/
def Loc.joinAll {Δ : Scopes} : List (Loc Δ) → Loc Δ
  | [] => Loc.global
  | m :: ms => Loc.join m (Loc.joinAll ms)

theorem Loc.ofSet_eq_joinAll (Δ : Scopes) : ∀ cs : List String,
    Loc.ofSet Δ cs = Loc.joinAll (cs.map (Loc.ofName Δ))
  | [] => rfl
  | n :: cs => by
    apply Loc.ext
    simp only [Loc.ofSet, List.map, Loc.joinAll, Loc.join, Loc.ofName, setLvl]
    have := Loc.ofSet_eq_joinAll Δ cs
    have := congrArg Loc.lvl this
    simp only [Loc.ofSet] at this
    rw [this]

/-! ### The spec's "innermost of the captured scopes" -/

/-- Spec reading: the innermost scope among those a capture set names, found by walking the chain from the inside. -/
def innermost (Δ : Scopes) (cs : List String) : Option String :=
  (snames Δ).find? (fun n => decide (n ∈ cs))

def innerMode (Δ : Scopes) (cs : List String) : Loc Δ :=
  match innermost Δ cs with
  | none => Loc.global
  | some c => Loc.ofName Δ c

theorem innerLvl_cons_of_mem {Δ : Scopes} {c : String} {b : Bool} {cs : List String} (h : c ∈ cs) :
    (innerMode ((c, b) :: Δ) cs).lvl = Δ.length + 1 := by
  simp [innerMode, innermost, snames, List.find?_cons, h, Loc.ofName, lvlName]

theorem innerLvl_cons_of_not_mem {Δ : Scopes} {c : String} {b : Bool} {cs : List String} (h : c ∉ cs) :
    (innerMode ((c, b) :: Δ) cs).lvl = (innerMode Δ cs).lvl := by
  have e : innermost ((c, b) :: Δ) cs = innermost Δ cs := by
    simp [innermost, snames, List.find?_cons, h]
  unfold innerMode
  rw [e]
  cases hf : innermost Δ cs with
  | none => rfl
  | some x =>
    have hx := List.find?_some hf
    simp at hx
    have hne : c ≠ x := fun e => h (by subst e; exact hx)
    simp only [Loc.ofName]
    exact lvlName_cons_ne hne

/-- Combining captured scopes by join gives the innermost one: the spec's capture-set rule is the join of the modes. -/
theorem innermost_eq_join : ∀ (Δ : Scopes) (cs : List String),
    (∀ n ∈ cs, n ∈ snames Δ) → innerMode Δ cs = Loc.ofSet Δ cs
  | [], cs, h => by
    apply Loc.ext
    have : cs = [] := List.eq_nil_iff_forall_not_mem.mpr (fun n hn => by simpa [snames] using h n hn)
    subst this
    simp [innerMode, innermost, snames, Loc.ofSet, setLvl, Loc.global]
  | (c, b) :: Δ, cs, h => by
    apply Loc.ext
    by_cases hc : c ∈ cs
    · rw [innerLvl_cons_of_mem hc]
      simp only [Loc.ofSet]
      apply Nat.le_antisymm
      · have := lvl_le_setLvl ((c, b) :: Δ) hc
        rw [lvlName_cons_self] at this
        exact this
      · simpa using setLvl_le ((c, b) :: Δ) cs
    · rw [innerLvl_cons_of_not_mem hc]
      have hΔ : ∀ n ∈ cs, n ∈ snames Δ := by
        intro n hn
        rcases mem_snames_cons.mp (h n hn) with rfl | this
        · exact absurd hn hc
        · exact this
      rw [innermost_eq_join Δ cs hΔ]
      simp only [Loc.ofSet]
      exact setLvl_congr (fun n hn => (lvlName_cons_ne (fun e => hc (by subst e; exact hn))).symm)

/-- Same fact in the order of restriction: innermost is the meet of the modes there. -/
theorem innermost_is_glb_restricts (Δ : Scopes) (cs : List String) (h : ∀ n ∈ cs, n ∈ snames Δ) :
    ∀ n ∈ cs, Loc.Restricts (innerMode Δ cs) (Loc.ofName Δ n) := by
  intro n hn
  rw [innermost_eq_join Δ cs h]
  exact lvl_le_setLvl Δ hn

end Lumo.Modes
