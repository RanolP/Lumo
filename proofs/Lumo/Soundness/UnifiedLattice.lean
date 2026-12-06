import Lumo.Soundness.UnifiedDecide

set_option linter.unusedSimpArgs false

/-! Joins and meets of types, for inference. Value types always have a join (`union`) and
a meet (at worst `never`). Computation types have no least element, so their joins and
meets are partial: `none` means the two types have no common supertype (or subtype). -/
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
  | .never, _ => .never
  | .union a1 a2, b => joinV (meetV a1 b) (meetV a2 b)
  | a, .union b1 b2 => joinV (meetV a b1) (meetV a b2)
  | .tuple as, .tuple bs => match meetVs as bs with
    | some ms => .tuple ms
    | none => .never
  | .thunk c r, .thunk d q => match meetC r q with
    | some m => if cwf (inter c d) [] m then .thunk (inter c d) m else .never
    | none => .never
  | a, b => if a = b then a else .never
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
def meetC : CTy → CTy → Option CTy
  | .ret a, .ret b => some (.ret (meetV a b))
  | .fn es vs cs r, .fn fs ws ds q => match joinVs vs ws, joinCs cs ds, meetC r q with
    | some us, some ks, some m => some (.fn (inter es fs) us ks m)
    | _, _, _ => none
  | .bundle fs, .bundle gs => (meetFields fs gs).map .bundle
  | .handler r cs, .handler q ds => if r = q ∧ cs.isPerm ds then some (.handler r cs) else none
  | _, _ => none
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [CTy.size]; omega
def joinC : CTy → CTy → Option CTy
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
  | a :: as, b :: bs => match meetC a b, meetCs as bs with
    | some m, some ms => some (m :: ms)
    | _, _ => none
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
      match meetC a b, meetFields as bs with
      | some m, some ms => some ((t, m) :: ms)
      | _, _ => none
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
theorem lattice_bounds :
    (∀ a b : VTy, SubV (meetV a b) a ∧ SubV (meetV a b) b) ∧
    (∀ a b m, meetC a b = some m → SubC m a ∧ SubC m b) ∧
    (∀ as bs ms, meetFields as bs = some ms → SubFields ms as ∧ SubFields ms bs) ∧
    (∀ as bs ms, joinCs as bs = some ms → SubCs as ms ∧ SubCs bs ms) ∧
    (∀ a b m, joinC a b = some m → SubC a m ∧ SubC b m) ∧
    (∀ as bs ms, joinFields as bs = some ms → SubFields as ms ∧ SubFields bs ms) ∧
    (∀ as bs ms, meetCs as bs = some ms → SubCs ms as ∧ SubCs ms bs) ∧
    (∀ as bs ms, meetVs as bs = some ms → SubVs ms as ∧ SubVs ms bs) := by
  apply meetV.mutual_induct
    (motive1 := fun a b => SubV (meetV a b) a ∧ SubV (meetV a b) b)
    (motive2 := fun a b => ∀ m, meetC a b = some m → SubC m a ∧ SubC m b)
    (motive3 := fun as bs => ∀ ms, meetFields as bs = some ms → SubFields ms as ∧ SubFields ms bs)
    (motive4 := fun as bs => ∀ ms, joinCs as bs = some ms → SubCs as ms ∧ SubCs bs ms)
    (motive5 := fun a b => ∀ m, joinC a b = some m → SubC a m ∧ SubC b m)
    (motive6 := fun as bs => ∀ ms, joinFields as bs = some ms → SubFields as ms ∧ SubFields bs ms)
    (motive7 := fun as bs => ∀ ms, meetCs as bs = some ms → SubCs ms as ∧ SubCs ms bs)
    (motive8 := fun as bs => ∀ ms, meetVs as bs = some ms → SubVs ms as ∧ SubVs ms bs)
  -- meetV
  · intro x; rw [meetV]; exact ⟨.refl, .never⟩
  · intro a1 a2 b ih1 ih2; rw [meetV]
    exact ⟨joinV_lub (.trans ih1.1 .unionLeft) (.trans ih2.1 .unionRight), joinV_lub ih1.2 ih2.2⟩
  · intro a b1 b2 hn hu ih1 ih2; rw [meetV] <;> try assumption
    exact ⟨joinV_lub ih1.1 ih2.1, joinV_lub (.trans ih1.2 .unionLeft) (.trans ih2.2 .unionRight)⟩
  · intro as bs ms h ih; rw [meetV]; simp only [h]
    exact ⟨.tuple (ih ms h).1, .tuple (ih ms h).2⟩
  · intro as bs h _; rw [meetV]; simp only [h]; exact ⟨.never, .never⟩
  · intro c r d q m h hw ih; rw [meetV]; simp only [h, hw, ↓reduceIte]
    exact ⟨.thunk (inter_incl c d).1 (ih m h).1, .thunk (inter_incl c d).2 (ih m h).2⟩
  · intro c r d q m h hw _; rw [meetV]; simp only [h, hw, ↓reduceIte, Bool.false_eq_true]
    exact ⟨.never, .never⟩
  · intro c r d q h _; rw [meetV]; simp only [h]; exact ⟨.never, .never⟩
  · intro b _ _ _ _ _; rw [meetV] <;> try assumption
    simp only [↓reduceIte]; exact ⟨.refl, .refl⟩
  · intro a b _ _ _ _ _ hne; rw [meetV] <;> try assumption
    simp only [hne, ↓reduceIte]; exact ⟨.never, .never⟩
  -- meetC
  · intro a b ih m hm; rw [meetC] at hm; cases hm; exact ⟨.ret ih.1, .ret ih.2⟩
  · intro es vs cs r fs ws ds q us ks m hm hks hus ihcs ihr m' h
    rw [meetC] at h; simp only [hus, hks, hm, Option.some.injEq] at h; subst h
    have hj := joinVs_ub vs ws us hus
    exact ⟨.fn (inter_incl es fs).1 hj.1 (ihcs ks hks).1 (ihr m hm).1,
      .fn (inter_incl es fs).2 hj.2 (ihcs ks hks).2 (ihr m hm).2⟩
  · intro es vs cs r fs ws ds q hno _ _ m' h
    rw [meetC] at h; split at h
    · exact (hno _ _ _ ‹_› ‹_› ‹_›).elim
    · cases h
  · intro fs gs ih m h; rw [meetC] at h
    obtain ⟨ms, h2, rfl⟩ := Option.map_eq_some_iff.mp h
    exact ⟨.bundle (ih ms h2).1, .bundle (ih ms h2).2⟩
  · intro r cs q ds hc m h; rw [meetC] at h; simp only [hc, and_self, ↓reduceIte, Option.some.injEq] at h
    subst h; obtain ⟨rfl, hp⟩ := hc
    exact ⟨.refl, .handler (List.isPerm_iff.mp hp)⟩
  · intro r cs q ds hc m h; rw [meetC] at h; simp only [hc, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ _ _ m h; rw [meetC] at h <;> try assumption
    cases h
  -- meetFields
  · intro ms h; rw [meetFields] at h; cases h; exact ⟨.nil, .nil⟩
  · intro a as u b bs m ms hms hm iha ihas ms' h
    rw [meetFields] at h; simp only [↓reduceIte, hm, hms, Option.some.injEq] at h; subst h
    exact ⟨.cons (iha m hm).1 (ihas ms hms).1, .cons (iha m hm).2 (ihas ms hms).2⟩
  · intro a as u b bs hno _ _ ms' h
    rw [meetFields] at h; simp only [↓reduceIte] at h
    first
    | cases h
    | (split at h
       · exact (hno _ _ ‹_› ‹_›).elim
       · cases h)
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
  · intro r cs q ds hc m h; rw [joinC] at h; simp only [hc, and_self, ↓reduceIte, Option.some.injEq] at h
    subst h; obtain ⟨rfl, hp⟩ := hc
    exact ⟨.refl, .handler (List.isPerm_iff.mp hp).symm⟩
  · intro r cs q ds hc m h; rw [joinC] at h; simp only [hc, ↓reduceIte, reduceCtorEq] at h
  · intro x y _ _ _ _ m h; rw [joinC] at h <;> try assumption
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
  · intro a as b bs m ms hms hm iha ihas ms' h
    rw [meetCs] at h; simp only [hm, hms, Option.some.injEq] at h; subst h
    exact ⟨.cons (iha m hm).1 (ihas ms hms).1, .cons (iha m hm).2 (ihas ms hms).2⟩
  · intro a as b bs hno _ _ ms' h
    rw [meetCs] at h; split at h
    · exact (hno _ _ ‹_› ‹_›).elim
    · cases h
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

example : meetV (.union (.tag "a") (.tag "b")) (.union (.tag "b") (.tag "c")) = .tag "b" := by decide +kernel
example : joinC (.fn [] [.union (.tag "a") (.tag "b")] [] (.ret (.tag "x")))
    (.fn [] [.union (.tag "b") (.tag "c")] [] (.ret (.tag "y"))) =
    some (.fn [] [.tag "b"] [] (.ret (.union (.tag "x") (.tag "y")))) := by decide +kernel

end Lumo.Soundness.Unified
