import Lumo.Soundness.UnifiedDecide

set_option linter.unusedSimpArgs false

/-! Joins and meets of types, for inference. Value types always have a join (`union`) and
a meet (at worst `bot_v`). Computation types always have a meet (at worst `bot_c`), but no
greatest element, so their joins are partial: `none` means the two types have no common
supertype. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def inter {α : Type} [DecidableEq α] (xs ys : List α) : List α := xs.filter fun x => memb x ys

/-- Least upper bound of value types; avoids a `union` when one side already covers the other. -/
def joinV (a b : VTy) : VTy := if subV a b then b else if subV b a then a else .union a b

def joinVs : List VTy → List VTy → Option (List VTy)
  | [], [] => some []
  | a :: as, b :: bs => (joinVs as bs).map (joinV a b :: ·)
  | _, _ => none

mutual
def meetV : VTy → VTy → VTy
  | .bot_v, _ => .bot_v
  | .union a1 a2, b => joinV (meetV a1 b) (meetV a2 b)
  | a, .union b1 b2 => joinV (meetV a b1) (meetV a b2)
  | .tuple as, .tuple bs => match meetVs as bs with
    | some ms => .tuple ms
    | none => .bot_v
  | .thunk r, .thunk q => .thunk (meetC r q)
  | a, b => if a = b then a else .bot_v
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [VTy.size]; omega
def meetVs : List VTy → List VTy → Option (List VTy)
  | [], [] => some []
  | a :: as, b :: bs => match meetVs as bs with
    | some ms => some (meetV a b :: ms)
    | none => none
  | _, _ => none
  termination_by a b => VTys.size a + VTys.size b
  decreasing_by all_goals simp only [VTys.size]; omega
def meetC : CTy → CTy → CTy
  | .bot_c, _ => .bot_c
  | .ret a, .ret b => .ret (meetV a b)
  | .fn es vs cs r, .fn fs ws ds q => match joinVs vs ws, joinCs cs ds with
    | some us, some ks => .fn (inter es fs) us ks (meetC r q)
    | _, _ => .bot_c
  | .bundle fs, .bundle gs => match meetFields fs gs with
    | some ms => .bundle ms
    | none => .bot_c
  | .handler r cs, .handler q ds => if r = q ∧ cs.isPerm ds then .handler r cs else .bot_c
  | _, _ => .bot_c
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [CTy.size]; omega
def joinC : CTy → CTy → Option CTy
  | .bot_c, b => some b
  | a, .bot_c => some a
  | .ret a, .ret b => some (.ret (joinV a b))
  | .fn es vs cs r, .fn fs ws ds q => match meetVs vs ws, meetCs cs ds, joinC r q with
    | some us, some ks, some m => some (.fn (es ++ fs) us ks m)
    | _, _, _ => none
  | .bundle fs, .bundle gs => (joinFields fs gs).map .bundle
  | .handler r cs, .handler q ds => if r = q ∧ cs.isPerm ds then some (.handler r cs) else none
  | _, _ => none
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [CTy.size]; omega
def meetCs : List CTy → List CTy → Option (List CTy)
  | [], [] => some []
  | a :: as, b :: bs => match meetCs as bs with
    | some ms => some (meetC a b :: ms)
    | none => none
  | _, _ => none
  termination_by a b => CTys.size a + CTys.size b
  decreasing_by all_goals simp only [CTys.size]; omega
def joinCs : List CTy → List CTy → Option (List CTy)
  | [], [] => some []
  | a :: as, b :: bs => match joinC a b, joinCs as bs with
    | some m, some ms => some (m :: ms)
    | _, _ => none
  | _, _ => none
  termination_by a b => CTys.size a + CTys.size b
  decreasing_by all_goals simp only [CTys.size]; omega
def meetFields : List (String × CTy) → List (String × CTy) → Option (List (String × CTy))
  | [], [] => some []
  | (t, a) :: as, (u, b) :: bs => if t = u then
      match meetFields as bs with
      | some ms => some ((t, meetC a b) :: ms)
      | none => none
    else none
  | _, _ => none
  termination_by a b => TypeFields.size a + TypeFields.size b
  decreasing_by all_goals simp only [TypeFields.size]; omega
def joinFields : List (String × CTy) → List (String × CTy) → Option (List (String × CTy))
  | [], [] => some []
  | (t, a) :: as, (u, b) :: bs => if t = u then
      match joinC a b, joinFields as bs with
      | some m, some ms => some ((t, m) :: ms)
      | _, _ => none
    else none
  | _, _ => none
  termination_by a b => TypeFields.size a + TypeFields.size b
  decreasing_by all_goals simp only [TypeFields.size]; omega
end

theorem joinV_ub (a b : VTy) : SubV a (joinV a b) ∧ SubV b (joinV a b) := by
  unfold joinV
  by_cases h1 : subV a b = true
  · simp only [h1, ↓reduceIte]; exact ⟨subV_sound h1, .refl⟩
  · by_cases h2 : subV b a = true
    · simp only [h1, h2, ↓reduceIte, Bool.false_eq_true]; exact ⟨.refl, subV_sound h2⟩
    · simp only [h1, h2, ↓reduceIte, Bool.false_eq_true]; exact ⟨.unionLeft, .unionRight⟩

theorem joinV_lub (ha : SubV a t) (hb : SubV b t) : SubV (joinV a b) t := by
  unfold joinV
  split
  · exact hb
  · split
    · exact ha
    · exact .unionElim ha hb

theorem joinVs_ub : ∀ (as bs us : List VTy), joinVs as bs = some us → SubVs as us ∧ SubVs bs us
  | [], [], us, h => by simp [joinVs] at h; subst h; exact ⟨.nil, .nil⟩
  | a :: as, b :: bs, us, h => by
    simp only [joinVs, Option.map_eq_some_iff] at h
    obtain ⟨us', h', rfl⟩ := h
    obtain ⟨h1, h2⟩ := joinVs_ub as bs us' h'
    exact ⟨.cons (joinV_ub a b).1 h1, .cons (joinV_ub a b).2 h2⟩
  | [], _ :: _, _, h | _ :: _, [], _, h => by simp [joinVs] at h

theorem inter_incl {α : Type} [DecidableEq α] (xs ys : List α) : Included (inter xs ys) xs ∧ Included (inter xs ys) ys := by
  constructor <;> intro x hx <;> simp [inter, List.mem_filter, memb_iff] at hx
  · exact hx.1
  · exact hx.2

theorem SubFields.tags : SubFields as bs → as.map Prod.fst = bs.map Prod.fst
  | .nil => rfl
  | .cons _ h => by simp [SubFields.tags h]

/-- Meets are lower bounds and joins are upper bounds. -/
theorem subC_bot_c (r : CTy) : subC .bot_c r = true := subC_complete .bot_c

/-- Meets are lower bounds and joins are upper bounds. -/
theorem lattice_bounds :
    (∀ a b : VTy, SubV (meetV a b) a ∧ SubV (meetV a b) b) ∧
    (∀ a b : CTy, SubC (meetC a b) a ∧ SubC (meetC a b) b) ∧
    (∀ as bs ms, meetFields as bs = some ms → SubFields ms as ∧ SubFields ms bs) ∧
    (∀ as bs ms, joinCs as bs = some ms → SubCs as ms ∧ SubCs bs ms) ∧
    (∀ a b m, joinC a b = some m → SubC a m ∧ SubC b m) ∧
    (∀ as bs ms, joinFields as bs = some ms → SubFields as ms ∧ SubFields bs ms) ∧
    (∀ as bs ms, meetCs as bs = some ms → SubCs ms as ∧ SubCs ms bs) ∧
    (∀ as bs ms, meetVs as bs = some ms → SubVs ms as ∧ SubVs ms bs) := by
  apply meetV.mutual_induct
    (motive1 := fun a b => SubV (meetV a b) a ∧ SubV (meetV a b) b)
    (motive2 := fun a b => SubC (meetC a b) a ∧ SubC (meetC a b) b)
    (motive3 := fun as bs => ∀ ms, meetFields as bs = some ms → SubFields ms as ∧ SubFields ms bs)
    (motive4 := fun as bs => ∀ ms, joinCs as bs = some ms → SubCs as ms ∧ SubCs bs ms)
    (motive5 := fun a b => ∀ m, joinC a b = some m → SubC a m ∧ SubC b m)
    (motive6 := fun as bs => ∀ ms, joinFields as bs = some ms → SubFields as ms ∧ SubFields bs ms)
    (motive7 := fun as bs => ∀ ms, meetCs as bs = some ms → SubCs ms as ∧ SubCs ms bs)
    (motive8 := fun as bs => ∀ ms, meetVs as bs = some ms → SubVs ms as ∧ SubVs ms bs)
  -- meetV
  · intro x; rw [meetV]; exact ⟨.refl, .bot_v⟩
  · intro a1 a2 b ih1 ih2; rw [meetV]
    exact ⟨joinV_lub (.trans ih1.1 .unionLeft) (.trans ih2.1 .unionRight), joinV_lub ih1.2 ih2.2⟩
  · intro a b1 b2 hn hu ih1 ih2; rw [meetV] <;> try assumption
    exact ⟨joinV_lub ih1.1 ih2.1, joinV_lub (.trans ih1.2 .unionLeft) (.trans ih2.2 .unionRight)⟩
  · intro as bs ms h ih; rw [meetV]; simp only [h]
    exact ⟨.tuple (ih ms h).1, .tuple (ih ms h).2⟩
  · intro as bs h _; rw [meetV]; simp only [h]; exact ⟨.bot_v, .bot_v⟩
  · intro r q ih; rw [meetV]; exact ⟨.thunk ih.1, .thunk ih.2⟩
  · intro b _ _ _ _ _; rw [meetV] <;> try assumption
    simp only [↓reduceIte]; exact ⟨.refl, .refl⟩
  · intro a b _ _ _ _ _ hne; rw [meetV] <;> try assumption
    simp only [hne, ↓reduceIte]; exact ⟨.bot_v, .bot_v⟩
  -- meetC
  · intro x; rw [meetC]; exact ⟨.refl, .bot_c⟩
  · intro a b ih; rw [meetC]; exact ⟨.ret ih.1, .ret ih.2⟩
  · intro es vs cs r fs ws ds q us ks hks hus ihcs ihr
    rw [meetC]; simp only [hus, hks]
    have hj := joinVs_ub vs ws us hus
    exact ⟨.fn (inter_incl es fs).1 hj.1 (ihcs ks hks).1 ihr.1,
      .fn (inter_incl es fs).2 hj.2 (ihcs ks hks).2 ihr.2⟩
  · intro es vs cs r fs ws ds q hno _
    rw [meetC]
    rcases h1 : joinVs vs ws with _ | us <;> rcases h2 : joinCs cs ds with _ | ks <;>
      first | exact (hno _ _ h1 h2).elim | exact ⟨.bot_c, .bot_c⟩
  · intro fs gs ms h ih; rw [meetC]; simp only [h]
    exact ⟨.bundle (ih ms h).1, .bundle (ih ms h).2⟩
  · intro fs gs h _; rw [meetC]; simp only [h]; exact ⟨.bot_c, .bot_c⟩
  · intro r cs q ds hc
    obtain ⟨rfl, hp⟩ := hc
    rw [meetC, if_pos ⟨rfl, hp⟩]
    exact ⟨.refl, .handler (List.isPerm_iff.mp hp)⟩
  · intro r cs q ds hc; rw [meetC, if_neg hc]; exact ⟨.bot_c, .bot_c⟩
  · intro x y _ _ _ _ _; rw [meetC] <;> try assumption
    exact ⟨.bot_c, .bot_c⟩
  -- meetFields
  · intro ms h; rw [meetFields] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as u b bs ms hms ihas iha ms' h
    rw [meetFields] at h; simp only [↓reduceIte, hms, Option.some.injEq] at h; subst h
    exact ⟨.cons iha.1 (ihas ms hms).1, .cons iha.2 (ihas ms hms).2⟩
  · intro a as u b bs hno _ ms' h
    rw [meetFields] at h; simp only [↓reduceIte, hno, reduceCtorEq] at h
  · intro t a as u b bs hne ms h; rw [meetFields] at h; simp only [hne, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetFields] at h <;> try assumption
    cases h
  -- joinCs
  · intro ms h; rw [joinCs] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as b bs m ms hms hm iha ihas ms' h
    rw [joinCs] at h; simp only [hm, hms, Option.some.injEq] at h; subst h
    exact ⟨.cons (iha m hm).1 (ihas ms hms).1, .cons (iha m hm).2 (ihas ms hms).2⟩
  · intro a as b bs hno _ _ ms' h
    rw [joinCs] at h; split at h
    · exact (hno _ _ ‹_› ‹_›).elim
    · cases h
  · intro x y _ _ ms h; rw [joinCs] at h <;> try assumption
    cases h
  -- joinC
  · intro b m h; rw [joinC] at h; cases h; exact ⟨.bot_c, .refl⟩
  · intro a _ m h; rw [joinC] at h <;> try assumption
    cases h; exact ⟨.refl, .bot_c⟩
  · intro a b m hm; rw [joinC] at hm; cases hm; exact ⟨.ret (joinV_ub a b).1, .ret (joinV_ub a b).2⟩
  · intro es vs cs r fs ws ds q us ks m hm hks hus ihvs ihcs ihr m' h
    rw [joinC] at h; simp only [hus, hks, hm, Option.some.injEq] at h; subst h
    exact ⟨.fn (fun x hx => List.mem_append_left _ hx) (ihvs us hus).1 (ihcs ks hks).1 (ihr m hm).1,
      .fn (fun x hx => List.mem_append_right _ hx) (ihvs us hus).2 (ihcs ks hks).2 (ihr m hm).2⟩
  · intro es vs cs r fs ws ds q hno _ _ _ m' h
    rw [joinC] at h; split at h
    · exact (hno _ _ _ ‹_› ‹_› ‹_›).elim
    · cases h
  · intro fs gs ih m h; rw [joinC] at h
    obtain ⟨ms, h2, rfl⟩ := Option.map_eq_some_iff.mp h
    exact ⟨.bundle (ih ms h2).1, .bundle (ih ms h2).2⟩
  · intro r cs q ds hc m h
    obtain ⟨rfl, hp⟩ := hc
    rw [joinC, if_pos ⟨rfl, hp⟩] at h; cases h
    exact ⟨.refl, .handler (List.isPerm_iff.mp hp).symm⟩
  · intro r cs q ds hc m h; rw [joinC, if_neg hc] at h; cases h
  · intro x y _ _ _ _ _ _ m h; rw [joinC] at h <;> try assumption
    cases h
  -- joinFields
  · intro ms h; rw [joinFields] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as u b bs m ms hms hm iha ihas ms' h
    rw [joinFields] at h; simp only [↓reduceIte, hm, hms, Option.some.injEq] at h; subst h
    exact ⟨.cons (iha m hm).1 (ihas ms hms).1, .cons (iha m hm).2 (ihas ms hms).2⟩
  · intro a as u b bs hno _ _ ms' h
    rw [joinFields] at h; simp only [↓reduceIte] at h
    first
    | cases h
    | (split at h
       · exact (hno _ _ ‹_› ‹_›).elim
       · cases h)
  · intro t a as u b bs hne ms h; rw [joinFields] at h; simp only [hne, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [joinFields] at h <;> try assumption
    cases h
  -- meetCs
  · intro ms h; rw [meetCs] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as b bs ms hms ihas iha ms' h
    rw [meetCs] at h; simp only [hms, Option.some.injEq] at h; subst h
    exact ⟨.cons iha.1 (ihas ms hms).1, .cons iha.2 (ihas ms hms).2⟩
  · intro a as b bs hms _ ms' h
    rw [meetCs] at h; simp only [hms, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetCs] at h <;> try assumption
    cases h
  -- meetVs
  · intro ms h; rw [meetVs] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as b bs ms hms ihas iha ms' h
    rw [meetVs] at h; simp only [hms, Option.some.injEq] at h; subst h
    exact ⟨.cons iha.1 (ihas ms hms).1, .cons iha.2 (ihas ms hms).2⟩
  · intro a as b bs hms _ ms' h
    rw [meetVs] at h; simp only [hms, reduceCtorEq] at h
  · intro x y _ _ ms h; rw [meetVs] at h <;> try assumption
    cases h

/-! Meets are greatest lower bounds and joins are least upper bounds. -/

/-- The outermost constructor of a computation type. -/
def CTy.head : CTy → Nat
  | .ret _ => 0
  | .fn _ _ _ _ => 1
  | .bundle _ => 2
  | .handler _ _ => 3
  | .bot_c => 4

theorem subC_head (h : subC a b = true) : a = .bot_c ∨ a.head = b.head := by
  rcases (subC_iff a b).mp h with rfl | ⟨_, _, rfl, rfl, _⟩ | ⟨_, _, _, _, _, _, _, _, rfl, rfl, _⟩ |
    ⟨_, _, rfl, rfl, _⟩ | ⟨_, _, _, rfl, rfl, _⟩ <;> simp [CTy.head]

theorem subV_structural_inv (ht : t.structural) (ha : ∀ a1 a2, a ≠ .union a1 a2)
    (h : subV t a = true) :
    (∃ ts as, t = .tuple ts ∧ a = .tuple as ∧ subVs ts as = true) ∨
    (∃ r q, t = .thunk r ∧ a = .thunk q ∧ subC r q = true) ∨ (t = a ∧ t.atom) := by
  rcases (subV_iff t a).mp h with rfl | ⟨_, _, rfl, _⟩ | ⟨_, _, _, rfl, _⟩ | ⟨_, _, h⟩
  · exact ht.elim
  · exact ht.elim
  · exact (ha _ _ rfl).elim
  · exact h

theorem lift_structural {a b m : VTy}
    (h : ∀ t, t.structural → subV t a = true → subV t b = true → subV t m = true) :
    ∀ t, subV t a = true → subV t b = true → subV t m = true
  | .bot_v, _, _ => subV_bot_v _
  | .union t1 t2, h1, h2 => by
    rw [subV_union, Bool.and_eq_true] at h1 h2 ⊢
    exact ⟨lift_structural h t1 h1.1 h2.1, lift_structural h t2 h1.2 h2.2⟩
  | .tag _, h1, h2 | .tuple _, h1, h2 | .var _, h1, h2 | .mu _ _, h1, h2 | .thunk _, h1, h2
  | .cap _, h1, h2 => h _ trivial h1 h2

theorem joinVs_lub : ∀ (as bs us : List VTy), subVs as us = true → subVs bs us = true →
    ∃ js, joinVs as bs = some js ∧ subVs js us = true := by
  intro as
  induction as with
  | nil =>
    intro bs us h1 h2
    cases us <;> cases bs <;> simp [subVs, joinVs] at h1 h2 ⊢
  | cons a as ih =>
    intro bs us h1 h2
    rcases us with _ | ⟨u, us⟩ <;> rcases bs with _ | ⟨b, bs⟩ <;> simp only [subVs, Bool.and_eq_true,
      Bool.false_eq_true] at h1 h2
    obtain ⟨js, hj, hs⟩ := ih bs us h1.2 h2.2
    refine ⟨joinV a b :: js, by simp [joinVs, hj], ?_⟩
    simp only [subVs, Bool.and_eq_true]
    exact ⟨subV_complete (joinV_lub (subV_sound h1.1) (subV_sound h2.1)), hs⟩

theorem lattice_principal_all :
    (∀ a b : VTy, ∀ t, t.structural → subV t a = true → subV t b = true → subV t (meetV a b) = true) ∧
    (∀ a b : CTy, ∀ r, subC r a = true → subC r b = true → subC r (meetC a b) = true) ∧
    (∀ as bs, ∀ rs, subFields rs as = true → subFields rs bs = true →
      ∃ ms, meetFields as bs = some ms ∧ subFields rs ms = true) ∧
    (∀ as bs, ∀ us, subCs as us = true → subCs bs us = true →
      ∃ ms, joinCs as bs = some ms ∧ subCs ms us = true) ∧
    (∀ a b : CTy, ∀ u, subC a u = true → subC b u = true → ∃ m, joinC a b = some m ∧ subC m u = true) ∧
    (∀ as bs, ∀ us, subFields as us = true → subFields bs us = true →
      ∃ ms, joinFields as bs = some ms ∧ subFields ms us = true) ∧
    (∀ as bs, ∀ rs, subCs rs as = true → subCs rs bs = true →
      ∃ ms, meetCs as bs = some ms ∧ subCs rs ms = true) ∧
    (∀ as bs, ∀ ts, subVs ts as = true → subVs ts bs = true →
      ∃ ms, meetVs as bs = some ms ∧ subVs ts ms = true) := by
  apply meetV.mutual_induct
    (motive1 := fun a b => ∀ t, t.structural → subV t a = true → subV t b = true →
      subV t (meetV a b) = true)
    (motive2 := fun a b => ∀ r, subC r a = true → subC r b = true → subC r (meetC a b) = true)
    (motive3 := fun as bs => ∀ rs, subFields rs as = true → subFields rs bs = true →
      ∃ ms, meetFields as bs = some ms ∧ subFields rs ms = true)
    (motive4 := fun as bs => ∀ us, subCs as us = true → subCs bs us = true →
      ∃ ms, joinCs as bs = some ms ∧ subCs ms us = true)
    (motive5 := fun a b => ∀ u, subC a u = true → subC b u = true →
      ∃ m, joinC a b = some m ∧ subC m u = true)
    (motive6 := fun as bs => ∀ us, subFields as us = true → subFields bs us = true →
      ∃ ms, joinFields as bs = some ms ∧ subFields ms us = true)
    (motive7 := fun as bs => ∀ rs, subCs rs as = true → subCs rs bs = true →
      ∃ ms, meetCs as bs = some ms ∧ subCs rs ms = true)
    (motive8 := fun as bs => ∀ ts, subVs ts as = true → subVs ts bs = true →
      ∃ ms, meetVs as bs = some ms ∧ subVs ts ms = true)
  -- meetV
  · intro x t ht h1 _
    rcases subV_structural_inv ht (by intro _ _ h; cases h) h1 with
      ⟨_, _, _, h, _⟩ | ⟨_, _, _, h, _⟩ | ⟨rfl, _⟩
    · cases h
    · cases h
    · exact ht.elim
  · intro a1 a2 b ih1 ih2 t ht h1 h2
    rw [meetV]
    rw [subV_plain_union ht, Bool.or_eq_true] at h1
    rcases h1 with h1 | h1
    · exact subV_trans (ih1 t ht h1 h2) (subV_complete (joinV_ub _ _).1)
    · exact subV_trans (ih2 t ht h1 h2) (subV_complete (joinV_ub _ _).2)
  · intro a b1 b2 hn hu ih1 ih2 t ht h1 h2
    rw [meetV] <;> try assumption
    rw [subV_plain_union ht, Bool.or_eq_true] at h2
    rcases h2 with h2 | h2
    · exact subV_trans (ih1 t ht h1 h2) (subV_complete (joinV_ub _ _).1)
    · exact subV_trans (ih2 t ht h1 h2) (subV_complete (joinV_ub _ _).2)
  · intro as bs ms h ih t ht h1 h2
    rw [meetV]; simp only [h]
    rcases subV_structural_inv ht (by intro _ _ h; cases h) h1 with
      ⟨ts, _, rfl, he, hs1⟩ | ⟨_, _, _, he, _⟩ | ⟨rfl, hat⟩
    · cases he
      simp only [subV] at h2
      obtain ⟨ms', hm, hs⟩ := ih ts hs1 h2
      rw [h] at hm; cases hm
      simpa [subV] using hs
    · cases he
    · simp [VTy.atom] at hat
  · intro as bs h ih t ht h1 h2
    rcases subV_structural_inv ht (by intro _ _ h; cases h) h1 with
      ⟨ts, _, rfl, he, hs1⟩ | ⟨_, _, _, he, _⟩ | ⟨rfl, hat⟩
    · cases he
      simp only [subV] at h2
      obtain ⟨ms', hm, _⟩ := ih ts hs1 h2
      rw [h] at hm; cases hm
    · cases he
    · simp [VTy.atom] at hat
  · intro r q ih t ht h1 h2
    rw [meetV]
    rcases subV_structural_inv ht (by intro _ _ h; cases h) h1 with
      ⟨_, _, _, he, _⟩ | ⟨r0, _, rfl, he, hs1⟩ | ⟨rfl, hat⟩
    · cases he
    · cases he
      simp only [subV] at h2
      simpa [subV] using ih r0 hs1 h2
    · simp [VTy.atom] at hat
  · intro b _ _ _ _ _ t _ h1 _
    rw [meetV] <;> try assumption
    simpa using h1
  · intro a b _ hu hub htt hth hne t ht h1 h2
    exfalso
    rcases subV_structural_inv ht hu h1 with ⟨ts, as, rfl, rfl, _⟩ | ⟨r, q, rfl, rfl, _⟩ | ⟨rfl, hat⟩
    · rcases subV_structural_inv ht hub h2 with ⟨_, bs, he, rfl, _⟩ | ⟨_, _, he, _⟩ | ⟨he, _⟩
      · exact htt _ _ rfl rfl
      · cases he
      · exact htt _ _ rfl he.symm
    · rcases subV_structural_inv ht hub h2 with ⟨_, _, he, _⟩ | ⟨_, q', he, rfl, _⟩ | ⟨he, _⟩
      · cases he
      · exact hth _ _ rfl rfl
      · exact hth _ _ rfl he.symm
    · rcases subV_structural_inv ht hub h2 with ⟨_, _, he, _⟩ | ⟨_, _, he, _⟩ | ⟨he, _⟩
      · subst he; simp [VTy.atom] at hat
      · subst he; simp [VTy.atom] at hat
      · exact hne he
  -- meetC
  · intro x r h1 _; rw [meetC]; exact h1
  · intro a b ih r h1 h2
    rw [meetC]
    rcases (subC_iff r (.ret a)).mp h1 with rfl | ⟨x, _, rfl, he, hx⟩ | ⟨_, _, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, he, _⟩
    · exact subC_bot_c _
    all_goals cases he
    simp only [subC] at h2
    exact (subC_iff _ _).mpr (.inr (.inl ⟨_, _, rfl, rfl, lift_structural ih x hx h2⟩))
  · intro es vs cs r fs ws ds q us ks hks hus ihcs ihr r0 h1 h2
    rw [meetC]; simp only [hus, hks]
    rcases (subC_iff r0 _).mp h1 with rfl | ⟨_, _, _, he, _⟩ |
      ⟨e0, v0, c0, q0, _, _, _, _, rfl, he, hi1, hv1, hc1, hq1⟩ | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, he, _⟩
    · exact subC_bot_c _
    all_goals cases he
    simp only [subC, Bool.and_eq_true, effInclb_iff] at h2
    obtain ⟨⟨⟨hi2, hv2⟩, hc2⟩, hq2⟩ := h2
    obtain ⟨js, hj, hjs⟩ := joinVs_lub vs ws v0 hv1 hv2
    rw [hus] at hj; cases hj
    obtain ⟨ks', hk, hks'⟩ := ihcs c0 hc1 hc2
    rw [hks] at hk; cases hk
    simp only [subC, Bool.and_eq_true, effInclb_iff]
    refine ⟨⟨⟨fun x hx => ?_, hjs⟩, hks'⟩, ihr q0 hq1 hq2⟩
    simp [inter, List.mem_filter, memb_iff, hi1 x hx, hi2 x hx]
  · intro es vs cs r fs ws ds q hno ihcs r0 h1 h2
    rcases (subC_iff r0 _).mp h1 with rfl | ⟨_, _, _, he, _⟩ |
      ⟨e0, v0, c0, q0, _, _, _, _, rfl, he, hi1, hv1, hc1, hq1⟩ | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, he, _⟩
    · exact subC_bot_c _
    all_goals cases he
    exfalso
    simp only [subC, Bool.and_eq_true, effInclb_iff] at h2
    obtain ⟨⟨⟨_, hv2⟩, hc2⟩, _⟩ := h2
    obtain ⟨js, hj, _⟩ := joinVs_lub vs ws v0 hv1 hv2
    obtain ⟨ks', hk, _⟩ := ihcs c0 hc1 hc2
    exact hno _ _ hj hk
  · intro fs gs ms h ih r h1 h2
    rw [meetC]; simp only [h]
    rcases (subC_iff r _).mp h1 with rfl | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, _, he, _⟩ |
      ⟨f0, _, rfl, he, hf1⟩ | ⟨_, _, _, _, he, _⟩
    · exact subC_bot_c _
    all_goals cases he
    simp only [subC] at h2
    obtain ⟨ms', hm, hs⟩ := ih f0 hf1 h2
    rw [h] at hm; cases hm
    exact (subC_iff _ _).mpr (.inr (.inr (.inr (.inl ⟨_, _, rfl, rfl, hs⟩))))
  · intro fs gs h ih r h1 h2
    rcases (subC_iff r _).mp h1 with rfl | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, _, he, _⟩ |
      ⟨f0, _, rfl, he, hf1⟩ | ⟨_, _, _, _, he, _⟩
    · exact subC_bot_c _
    all_goals cases he
    exfalso
    simp only [subC] at h2
    obtain ⟨ms', hm, _⟩ := ih f0 hf1 h2
    rw [h] at hm; cases hm
  · intro r cs q ds hc r0 h1 _
    obtain ⟨rfl, hp0⟩ := hc
    rw [meetC, if_pos ⟨rfl, hp0⟩]
    rcases (subC_iff r0 _).mp h1 with rfl | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, _, he, _⟩ | ⟨_, c0, _, rfl, he, hp⟩
    · exact subC_bot_c _
    all_goals cases he
    exact (subC_iff _ _).mpr (.inr (.inr (.inr (.inr ⟨_, _, _, rfl, rfl, hp⟩))))
  · intro r cs q ds hc r0 h1 h2
    rcases (subC_iff r0 _).mp h1 with rfl | ⟨_, _, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, _, he, _⟩ | ⟨_, c0, _, rfl, he, hp⟩
    · exact subC_bot_c _
    all_goals cases he
    exfalso
    rcases (subC_iff _ _).mp h2 with he | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, he, _⟩ | ⟨_, _, _, he, he', hp'⟩ <;> cases he
    cases he'
    exact hc ⟨rfl, List.isPerm_iff.mpr (hp.symm.trans hp')⟩
  · intro x y hb hr hf hbun hh r h1 h2
    rw [meetC] <;> try assumption
    rcases subC_head h1 with rfl | e1
    · exact subC_bot_c _
    rcases subC_head h2 with rfl | e2
    · exact subC_bot_c _
    exfalso
    have := e1.symm.trans e2
    cases x <;> cases y <;> simp only [CTy.head] at this <;> first
      | exact hb rfl | exact hr _ _ rfl rfl | exact hf _ _ _ _ _ _ _ _ rfl rfl | exact hbun _ _ rfl rfl
      | exact hh _ _ _ _ rfl rfl | omega
  -- meetFields
  · intro rs h1 _
    cases rs with
    | nil => exact ⟨[], by simp [meetFields], by simp [subFields]⟩
    | cons _ _ => simp [subFields] at h1
  · intro a as u b bs ms hms ihas iha rs h1 h2
    rcases rs with _ | ⟨⟨t0, r0⟩, rs⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      obtain ⟨⟨rfl, hr1⟩, hs1⟩ := h1
      obtain ⟨⟨_, hr2⟩, hs2⟩ := h2
      obtain ⟨ms', hms', hs⟩ := ihas rs hs1 hs2
      rw [hms] at hms'; cases hms'
      refine ⟨(t0, meetC a b) :: ms, by simp [meetFields, hms], ?_⟩
      simp [subFields, iha r0 hr1 hr2, hs]
  · intro a as u b bs hno ihas rs h1 h2
    exfalso
    rcases rs with _ | ⟨⟨t0, r0⟩, rs⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      obtain ⟨ms', hms', _⟩ := ihas rs h1.2 h2.2
      rw [hno] at hms'; cases hms'
  · intro t a as u b bs hne rs h1 h2
    exfalso
    rcases rs with _ | ⟨⟨t0, r0⟩, rs⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      exact hne (h1.1.1.symm.trans h2.1.1)
  · intro x y hn hc rs h1 h2
    exfalso
    rcases x with _ | ⟨⟨t, a⟩, x⟩ <;> rcases y with _ | ⟨⟨u, b⟩, y⟩
    · exact hn rfl rfl
    · rcases rs with _ | ⟨⟨_, _⟩, _⟩ <;> simp [subFields] at h1 h2
    · rcases rs with _ | ⟨⟨_, _⟩, _⟩ <;> simp [subFields] at h1 h2
    · exact hc _ _ _ _ _ _ rfl rfl
  -- joinCs
  · intro us h1 _
    cases us with
    | nil => exact ⟨[], by simp [joinCs], by simp [subCs]⟩
    | cons _ _ => simp [subCs] at h1
  · intro a as b bs m ms hms hm iha ihas us h1 h2
    rcases us with _ | ⟨u, us⟩
    · simp [subCs] at h1
    · simp only [subCs, Bool.and_eq_true] at h1 h2
      obtain ⟨m', hm', hr⟩ := iha u h1.1 h2.1
      obtain ⟨ms', hms', hs⟩ := ihas us h1.2 h2.2
      rw [hm] at hm'; cases hm'; rw [hms] at hms'; cases hms'
      refine ⟨m :: ms, by simp [joinCs, hm, hms], ?_⟩
      simp [subCs, hr, hs]
  · intro a as b bs hno iha ihas us h1 h2
    exfalso
    rcases us with _ | ⟨u, us⟩
    · simp [subCs] at h1
    · simp only [subCs, Bool.and_eq_true] at h1 h2
      obtain ⟨m', hm', _⟩ := iha u h1.1 h2.1
      obtain ⟨ms', hms', _⟩ := ihas us h1.2 h2.2
      exact hno _ _ hm' hms'
  · intro x y hn hc us h1 h2
    exfalso
    rcases x with _ | ⟨a, x⟩ <;> rcases y with _ | ⟨b, y⟩
    · exact hn rfl rfl
    · rcases us with _ | ⟨_, _⟩ <;> simp [subCs] at h1 h2
    · rcases us with _ | ⟨_, _⟩ <;> simp [subCs] at h1 h2
    · exact hc _ _ _ _ rfl rfl
  -- joinC
  · intro b u _ h2; rw [joinC]; exact ⟨b, rfl, h2⟩
  · intro a ha u h1 _; rw [joinC] <;> try assumption
    exact ⟨a, rfl, h1⟩
  · intro a b u h1 h2
    rw [joinC]
    rcases (subC_iff _ u).mp h1 with he | ⟨_, y, he, rfl, hy⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, he, _⟩ | ⟨_, _, _, he, _⟩ <;> cases he
    simp only [subC] at h2
    exact ⟨_, rfl, by simpa [subC] using subV_complete (joinV_lub (subV_sound hy) (subV_sound h2))⟩
  · intro es vs cs r fs ws ds q us ks m hm hks hus ihvs ihcs ihr u h1 h2
    rw [joinC]; simp only [hus, hks, hm]
    rcases (subC_iff _ u).mp h1 with he | ⟨_, _, he, _⟩ |
      ⟨_, _, _, _, eu, vu, cu, qu, he, rfl, hi1, hv1, hc1, hq1⟩ | ⟨_, _, he, _⟩ | ⟨_, _, _, he, _⟩ <;>
      cases he
    simp only [subC, Bool.and_eq_true, effInclb_iff] at h2
    obtain ⟨⟨⟨hi2, hv2⟩, hc2⟩, hq2⟩ := h2
    obtain ⟨us', hu, hus'⟩ := ihvs vu hv1 hv2
    rw [hus] at hu; cases hu
    obtain ⟨ks', hk, hks'⟩ := ihcs cu hc1 hc2
    rw [hks] at hk; cases hk
    obtain ⟨m', hm', hq⟩ := ihr qu hq1 hq2
    rw [hm] at hm'; cases hm'
    refine ⟨_, rfl, ?_⟩
    simp only [subC, Bool.and_eq_true, effInclb_iff]
    refine ⟨⟨⟨fun x hx => ?_, hus'⟩, hks'⟩, hq⟩
    rcases List.mem_append.mp hx with hx | hx
    · exact hi1 x hx
    · exact hi2 x hx
  · intro es vs cs r fs ws ds q hno ihvs ihcs ihr u h1 h2
    exfalso
    rcases (subC_iff _ u).mp h1 with he | ⟨_, _, he, _⟩ |
      ⟨_, _, _, _, eu, vu, cu, qu, he, rfl, hi1, hv1, hc1, hq1⟩ | ⟨_, _, he, _⟩ | ⟨_, _, _, he, _⟩ <;>
      cases he
    simp only [subC, Bool.and_eq_true, effInclb_iff] at h2
    obtain ⟨⟨⟨_, hv2⟩, hc2⟩, hq2⟩ := h2
    obtain ⟨_, hu, _⟩ := ihvs vu hv1 hv2
    obtain ⟨_, hk, _⟩ := ihcs cu hc1 hc2
    obtain ⟨_, hm', _⟩ := ihr qu hq1 hq2
    exact hno _ _ _ hu hk hm'
  · intro fs gs ih u h1 h2
    rw [joinC]
    rcases (subC_iff _ u).mp h1 with he | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, g0, he, rfl, hf1⟩ | ⟨_, _, _, he, _⟩ <;> cases he
    simp only [subC] at h2
    obtain ⟨ms, hm, hs⟩ := ih g0 hf1 h2
    exact ⟨.bundle ms, by simp [hm], (subC_iff _ _).mpr (.inr (.inr (.inr (.inl ⟨_, _, rfl, rfl, hs⟩))))⟩
  · intro r cs q ds hc u h1 _
    obtain ⟨rfl, hp0⟩ := hc
    rw [joinC]; simp only [hp0, and_self, ↓reduceIte]
    exact ⟨_, rfl, h1⟩
  · intro r cs q ds hc u h1 h2
    exfalso
    rcases (subC_iff _ u).mp h1 with he | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, he, _⟩ | ⟨_, _, e0, he, rfl, hp⟩ <;> cases he
    rcases (subC_iff _ _).mp h2 with he | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
      ⟨_, _, he, _⟩ | ⟨_, _, _, he, he', hp'⟩ <;> cases he
    cases he'
    exact hc ⟨rfl, List.isPerm_iff.mpr (hp.trans hp'.symm)⟩
  · intro x y hx hy hr hf hb hh u h1 h2
    exfalso
    rcases subC_head h1 with rfl | e1
    · exact hx rfl
    rcases subC_head h2 with rfl | e2
    · exact hy rfl
    have := e1.trans e2.symm
    cases x <;> cases y <;> simp only [CTy.head] at this <;> first
      | exact hx rfl | exact hy rfl
      | exact hr _ _ rfl rfl | exact hf _ _ _ _ _ _ _ _ rfl rfl | exact hb _ _ rfl rfl
      | exact hh _ _ _ _ rfl rfl | omega
  -- joinFields
  · intro us h1 _
    cases us with
    | nil => exact ⟨[], by simp [joinFields], by simp [subFields]⟩
    | cons _ _ => simp [subFields] at h1
  · intro a as u b bs m ms hms hm iha ihas us h1 h2
    rcases us with _ | ⟨⟨t0, u0⟩, us⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      obtain ⟨⟨rfl, hr1⟩, hs1⟩ := h1
      obtain ⟨⟨_, hr2⟩, hs2⟩ := h2
      obtain ⟨m', hm', hr⟩ := iha u0 hr1 hr2
      obtain ⟨ms', hms', hs⟩ := ihas us hs1 hs2
      rw [hm] at hm'; cases hm'; rw [hms] at hms'; cases hms'
      refine ⟨(u, m) :: ms, by simp [joinFields, hm, hms], ?_⟩
      simp [subFields, hr, hs]
  · intro a as u b bs hno iha ihas us h1 h2
    exfalso
    rcases us with _ | ⟨⟨t0, u0⟩, us⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      obtain ⟨m', hm', _⟩ := iha u0 h1.1.2 h2.1.2
      obtain ⟨ms', hms', _⟩ := ihas us h1.2 h2.2
      exact hno _ _ hm' hms'
  · intro t a as u b bs hne us h1 h2
    exfalso
    rcases us with _ | ⟨⟨t0, u0⟩, us⟩
    · simp [subFields] at h1
    · simp only [subFields, Bool.and_eq_true, beq_iff_eq] at h1 h2
      exact hne (h1.1.1.trans h2.1.1.symm)
  · intro x y hn hc us h1 h2
    exfalso
    rcases x with _ | ⟨⟨t, a⟩, x⟩ <;> rcases y with _ | ⟨⟨u, b⟩, y⟩
    · exact hn rfl rfl
    · rcases us with _ | ⟨⟨_, _⟩, _⟩ <;> simp [subFields] at h1 h2
    · rcases us with _ | ⟨⟨_, _⟩, _⟩ <;> simp [subFields] at h1 h2
    · exact hc _ _ _ _ _ _ rfl rfl
  -- meetCs
  · intro rs h1 _
    cases rs with
    | nil => exact ⟨[], by simp [meetCs], by simp [subCs]⟩
    | cons _ _ => simp [subCs] at h1
  · intro a as b bs ms hms ihas iha rs h1 h2
    rcases rs with _ | ⟨r0, rs⟩
    · simp [subCs] at h1
    · simp only [subCs, Bool.and_eq_true] at h1 h2
      obtain ⟨ms', hms', hs⟩ := ihas rs h1.2 h2.2
      rw [hms] at hms'; cases hms'
      refine ⟨meetC a b :: ms, by simp [meetCs, hms], ?_⟩
      simp [subCs, iha r0 h1.1 h2.1, hs]
  · intro a as b bs hms ihas rs h1 h2
    exfalso
    rcases rs with _ | ⟨r0, rs⟩
    · simp [subCs] at h1
    · simp only [subCs, Bool.and_eq_true] at h1 h2
      obtain ⟨ms', hms', _⟩ := ihas rs h1.2 h2.2
      rw [hms] at hms'; cases hms'
  · intro x y hn hc rs h1 h2
    exfalso
    rcases x with _ | ⟨a, x⟩ <;> rcases y with _ | ⟨b, y⟩
    · exact hn rfl rfl
    · rcases rs with _ | ⟨_, _⟩ <;> simp [subCs] at h1 h2
    · rcases rs with _ | ⟨_, _⟩ <;> simp [subCs] at h1 h2
    · exact hc _ _ _ _ rfl rfl
  -- meetVs
  · intro ts h1 _
    cases ts with
    | nil => exact ⟨[], by simp [meetVs], by simp [subVs]⟩
    | cons _ _ => simp [subVs] at h1
  · intro a as b bs ms hms ihas iha ts h1 h2
    rcases ts with _ | ⟨t0, ts⟩
    · simp [subVs] at h1
    · simp only [subVs, Bool.and_eq_true] at h1 h2
      obtain ⟨ms', hms', hs⟩ := ihas ts h1.2 h2.2
      rw [hms] at hms'; cases hms'
      refine ⟨meetV a b :: ms, by simp [meetVs, hms], ?_⟩
      simp [subVs, lift_structural iha t0 h1.1 h2.1, hs]
  · intro a as b bs hms ihas rs h1 h2
    exfalso
    rcases rs with _ | ⟨r0, rs⟩
    · simp [subVs] at h1
    · simp only [subVs, Bool.and_eq_true] at h1 h2
      obtain ⟨ms', hms', _⟩ := ihas rs h1.2 h2.2
      rw [hms] at hms'; cases hms'
  · intro x y hn hc ts h1 h2
    exfalso
    rcases x with _ | ⟨a, x⟩ <;> rcases y with _ | ⟨b, y⟩
    · exact hn rfl rfl
    · rcases ts with _ | ⟨_, _⟩ <;> simp [subVs] at h1 h2
    · rcases ts with _ | ⟨_, _⟩ <;> simp [subVs] at h1 h2
    · exact hc _ _ _ _ rfl rfl

/-- `meetV` is the greatest lower bound of value types. -/
theorem meetV_glb (h1 : SubV t a) (h2 : SubV t b) : SubV t (meetV a b) :=
  subV_sound (lift_structural (lattice_principal_all.1 a b) t (subV_complete h1) (subV_complete h2))

/-- `meetC` is the greatest lower bound of computation types. -/
theorem meetC_glb (h1 : SubC r a) (h2 : SubC r b) : SubC r (meetC a b) :=
  subC_sound (lattice_principal_all.2.1 a b r (subC_complete h1) (subC_complete h2))

/-- Two computation types with a common supertype have a join, and it is the least one. -/
theorem joinC_lub (h1 : SubC a u) (h2 : SubC b u) : ∃ j, joinC a b = some j ∧ SubC j u :=
  let ⟨j, hj, hs⟩ := lattice_principal_all.2.2.2.2.1 a b u (subC_complete h1) (subC_complete h2)
  ⟨j, hj, subC_sound hs⟩

example : meetV (.union (.tag "a") (.tag "b")) (.union (.tag "b") (.tag "c")) = .tag "b" := by decide +kernel
example : joinC (.fn [] [.union (.tag "a") (.tag "b")] [] (.ret (.tag "x")))
    (.fn [] [.union (.tag "b") (.tag "c")] [] (.ret (.tag "y"))) =
    some (.fn [] [.tag "b"] [] (.ret (.union (.tag "x") (.tag "y")))) := by decide +kernel

end Lumo.Soundness.Unified
