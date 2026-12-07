import Lumo.Soundness.Unified

set_option linter.unusedSimpArgs false

/-! Algorithmic subtyping for the unified calculus. `subV` and `subC` decide `SubV` and
`SubC`: they follow the shape of the two types, with no transitivity rule. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-! Structural equality of types. -/

mutual
def VTy.eqb : VTy → VTy → Bool
  | .tag a, .tag b => a == b
  | .tuple as, .tuple bs => VTys.eqb as bs
  | .union a b, .union c d => a.eqb c && b.eqb d
  | .bot_v, .bot_v => true
  | .var a, .var b => a == b
  | .mu x a, .mu y b => x == y && a.eqb b
  | .thunk r, .thunk q => r.eqb q
  | .cap a, .cap b => decide (a = b)
  | _, _ => false
def VTys.eqb : List VTy → List VTy → Bool
  | [], [] => true
  | a :: as, b :: bs => a.eqb b && VTys.eqb as bs
  | _, _ => false
def CTy.eqb : CTy → CTy → Bool
  | .ret a, .ret b => a.eqb b
  | .fn es vs cs r, .fn fs ws ds q => decide (es = fs) && VTys.eqb vs ws && CTys.eqb cs ds && r.eqb q
  | .bundle fs, .bundle gs => TypeFields.eqb fs gs
  | .handler r cs, .handler q ds => r.eqb q && decide (cs = ds)
  | .bot_c, .bot_c => true
  | _, _ => false
def CTys.eqb : List CTy → List CTy → Bool
  | [], [] => true
  | a :: as, b :: bs => a.eqb b && CTys.eqb as bs
  | _, _ => false
def TypeFields.eqb : List (String × CTy) → List (String × CTy) → Bool
  | [], [] => true
  | (t, a) :: as, (u, b) :: bs => t == u && a.eqb b && TypeFields.eqb as bs
  | _, _ => false
end

mutual
theorem VTy.eqb_iff : ∀ (a b : VTy), a.eqb b = true ↔ a = b
  | .tag a, .tag b => by simp [VTy.eqb]
  | .tuple as, .tuple bs => by simp [VTy.eqb, VTys.eqb_iff as bs]
  | .union a b, .union c d => by simp [VTy.eqb, VTy.eqb_iff a c, VTy.eqb_iff b d]
  | .bot_v, .bot_v => by simp [VTy.eqb]
  | .var a, .var b => by simp [VTy.eqb]
  | .mu x a, .mu y b => by simp [VTy.eqb, VTy.eqb_iff a b]
  | .thunk r, .thunk q => by simp [VTy.eqb, CTy.eqb_iff r q]
  | .cap a, .cap b => by simp [VTy.eqb]
  | .tag _, .tuple _ | .tag _, .union _ _ | .tag _, .bot_v | .tag _, .var _ | .tag _, .mu _ _
  | .tag _, .thunk _ | .tag _, .cap _
  | .tuple _, .tag _ | .tuple _, .union _ _ | .tuple _, .bot_v | .tuple _, .var _ | .tuple _, .mu _ _
  | .tuple _, .thunk _ | .tuple _, .cap _
  | .union _ _, .tag _ | .union _ _, .tuple _ | .union _ _, .bot_v | .union _ _, .var _
  | .union _ _, .mu _ _ | .union _ _, .thunk _ | .union _ _, .cap _
  | .bot_v, .tag _ | .bot_v, .tuple _ | .bot_v, .union _ _ | .bot_v, .var _ | .bot_v, .mu _ _
  | .bot_v, .thunk _ | .bot_v, .cap _
  | .var _, .tag _ | .var _, .tuple _ | .var _, .union _ _ | .var _, .bot_v | .var _, .mu _ _
  | .var _, .thunk _ | .var _, .cap _
  | .mu _ _, .tag _ | .mu _ _, .tuple _ | .mu _ _, .union _ _ | .mu _ _, .bot_v | .mu _ _, .var _
  | .mu _ _, .thunk _ | .mu _ _, .cap _
  | .thunk _, .tag _ | .thunk _, .tuple _ | .thunk _, .union _ _ | .thunk _, .bot_v
  | .thunk _, .var _ | .thunk _, .mu _ _ | .thunk _, .cap _
  | .cap _, .tag _ | .cap _, .tuple _ | .cap _, .union _ _ | .cap _, .bot_v | .cap _, .var _
  | .cap _, .mu _ _ | .cap _, .thunk _ => by simp [VTy.eqb]
theorem VTys.eqb_iff : ∀ (as bs : List VTy), VTys.eqb as bs = true ↔ as = bs
  | [], [] => by simp [VTys.eqb]
  | a :: as, b :: bs => by simp [VTys.eqb, VTy.eqb_iff a b, VTys.eqb_iff as bs]
  | [], _ :: _ | _ :: _, [] => by simp [VTys.eqb]
theorem CTy.eqb_iff : ∀ (a b : CTy), a.eqb b = true ↔ a = b
  | .ret a, .ret b => by simp [CTy.eqb, VTy.eqb_iff a b]
  | .fn es vs cs r, .fn fs ws ds q => by
    simp [CTy.eqb, VTys.eqb_iff vs ws, CTys.eqb_iff cs ds, CTy.eqb_iff r q, and_assoc]
  | .bundle fs, .bundle gs => by simp [CTy.eqb, TypeFields.eqb_iff fs gs]
  | .handler r cs, .handler q ds => by simp [CTy.eqb, VTy.eqb_iff r q]
  | .bot_c, .bot_c => by simp [CTy.eqb]
  | .ret _, .bot_c | .fn _ _ _ _, .bot_c | .bundle _, .bot_c | .handler _ _, .bot_c
  | .bot_c, .ret _ | .bot_c, .fn _ _ _ _ | .bot_c, .bundle _ | .bot_c, .handler _ _ => by simp [CTy.eqb]
  | .ret _, .fn _ _ _ _ | .ret _, .bundle _ | .ret _, .handler _ _
  | .fn _ _ _ _, .ret _ | .fn _ _ _ _, .bundle _ | .fn _ _ _ _, .handler _ _
  | .bundle _, .ret _ | .bundle _, .fn _ _ _ _ | .bundle _, .handler _ _
  | .handler _ _, .ret _ | .handler _ _, .fn _ _ _ _ | .handler _ _, .bundle _ => by simp [CTy.eqb]
theorem CTys.eqb_iff : ∀ (as bs : List CTy), CTys.eqb as bs = true ↔ as = bs
  | [], [] => by simp [CTys.eqb]
  | a :: as, b :: bs => by simp [CTys.eqb, CTy.eqb_iff a b, CTys.eqb_iff as bs]
  | [], _ :: _ | _ :: _, [] => by simp [CTys.eqb]
theorem TypeFields.eqb_iff : ∀ (as bs : List (String × CTy)), TypeFields.eqb as bs = true ↔ as = bs
  | [], [] => by simp [TypeFields.eqb]
  | (t, a) :: as, (u, b) :: bs => by
    simp [TypeFields.eqb, CTy.eqb_iff a b, TypeFields.eqb_iff as bs, and_assoc]
  | [], _ :: _ | _ :: _, [] => by simp [TypeFields.eqb]
end

instance : DecidableEq VTy := fun a b => decidable_of_iff _ (VTy.eqb_iff a b)
instance : DecidableEq CTy := fun a b => decidable_of_iff _ (CTy.eqb_iff a b)

/-! The algorithm. -/

def inclb (xs ys : List Resource) : Bool := xs.all fun x => ys.any fun y => decide (x = y)
def effInclb (xs ys : EffectSet) : Bool := xs.all fun x => ys.any fun y => decide (x = y)

theorem inclb_iff : inclb xs ys = true ↔ Included xs ys := by simp [inclb, Included]
theorem effInclb_iff : effInclb xs ys = true ↔ Included xs ys := by simp [effInclb, Included]

mutual
def VTy.size : VTy → Nat
  | .tuple ts => VTys.size ts + 1
  | .union a b => a.size + b.size + 1
  | .mu _ t => t.size + 1
  | .thunk r => r.size + 1
  | _ => 1
def VTys.size : List VTy → Nat
  | [] => 1
  | t :: ts => t.size + VTys.size ts + 1
def CTy.size : CTy → Nat
  | .ret t => t.size + 1
  | .fn _ vs cs r => VTys.size vs + CTys.size cs + r.size + 1
  | .bundle fs => TypeFields.size fs + 1
  | .handler r _ => r.size + 1
  | .bot_c => 1
def CTys.size : List CTy → Nat
  | [] => 1
  | c :: cs => c.size + CTys.size cs + 1
def TypeFields.size : List (String × CTy) → Nat
  | [] => 1
  | (_, c) :: fs => c.size + TypeFields.size fs + 1
end

theorem VTy.size_pos (t : VTy) : 0 < t.size := by cases t <;> simp [VTy.size]
theorem CTy.size_pos (t : CTy) : 0 < t.size := by cases t <;> simp [CTy.size]

mutual
def subV : VTy → VTy → Bool
  | .bot_v, _ => true
  | .union a1 a2, b => subV a1 b && subV a2 b
  | .tuple ss, .tuple ts => subVs ss ts
  | .thunk r, .thunk q => subC r q
  | a, .union b1 b2 => a.eqb (.union b1 b2) || subV a b1 || subV a b2
  | a, b => a.eqb b
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [VTy.size]; omega
def subVs : List VTy → List VTy → Bool
  | [], [] => true
  | a :: as, b :: bs => subV a b && subVs as bs
  | _, _ => false
  termination_by a b => VTys.size a + VTys.size b
  decreasing_by all_goals simp only [VTys.size]; omega
def subC : CTy → CTy → Bool
  | .bot_c, _ => true
  | .ret a, .ret b => subV a b
  | .fn es vs cs r, .fn fs ws ds q => effInclb es fs && subVs ws vs && subCs ds cs && subC r q
  | .bundle fs, .bundle gs => subFields fs gs
  | .handler r cs, .handler q ds => r.eqb q && cs.isPerm ds
  | a, b => a.eqb b
  termination_by a b => a.size + b.size
  decreasing_by all_goals simp only [CTy.size]; omega
def subCs : List CTy → List CTy → Bool
  | [], [] => true
  | a :: as, b :: bs => subC a b && subCs as bs
  | _, _ => false
  termination_by a b => CTys.size a + CTys.size b
  decreasing_by all_goals simp only [CTys.size]; omega
def subFields : List (String × CTy) → List (String × CTy) → Bool
  | [], [] => true
  | (t, a) :: as, (u, b) :: bs => t == u && subC a b && subFields as bs
  | _, _ => false
  termination_by a b => TypeFields.size a + TypeFields.size b
  decreasing_by all_goals simp only [TypeFields.size]; omega
end


/-! Unfolding `subV` by the shape of its arguments. -/

/-- Neither `bot_v` nor a union: the types `subV` compares structurally. -/
def VTy.structural : VTy → Prop
  | .bot_v | .union _ _ => False
  | _ => True

theorem subV_bot_v (b : VTy) : subV .bot_v b = true := by cases b <;> simp [subV]

theorem subV_union (a1 a2 b : VTy) : subV (.union a1 a2) b = (subV a1 b && subV a2 b) := by
  cases b <;> simp [subV]

theorem subV_plain_union (ha : a.structural) (b1 b2 : VTy) : subV a (.union b1 b2) = (subV a b1 || subV a b2) := by
  cases a <;> simp [VTy.structural] at ha <;> simp [subV, VTy.eqb]

theorem subV_plain (ha : a.structural) (hb : b.structural) : subV a b =
    match a, b with
    | .tuple ss, .tuple ts => subVs ss ts
    | .thunk r, .thunk q => subC r q
    | a, b => a.eqb b := by
  cases a <;> cases b <;> simp [VTy.structural] at ha hb <;> simp [subV]

theorem subVs_eq : subVs as bs = match as, bs with
    | [], [] => true
    | a :: as, b :: bs => subV a b && subVs as bs
    | _, _ => false := by
  cases as <;> cases bs <;> simp [subVs]

theorem subC_eq (a b : CTy) : subC a b = match a, b with
    | .bot_c, _ => true
    | .ret a, .ret b => subV a b
    | .fn es vs cs r, .fn fs ws ds q => effInclb es fs && subVs ws vs && subCs ds cs && subC r q
    | .bundle fs, .bundle gs => subFields fs gs
    | .handler r cs, .handler q ds => r.eqb q && cs.isPerm ds
    | a, b => a.eqb b := by
  cases a <;> cases b <;> simp [subC]

theorem subCs_eq : subCs as bs = match as, bs with
    | [], [] => true
    | a :: as, b :: bs => subC a b && subCs as bs
    | _, _ => false := by
  cases as <;> cases bs <;> simp [subCs]

theorem subFields_eq : subFields as bs = match as, bs with
    | [], [] => true
    | (t, a) :: as, (u, b) :: bs => t == u && subC a b && subFields as bs
    | _, _ => false := by
  rcases as with _ | ⟨⟨t, a⟩, as⟩ <;> rcases bs with _ | ⟨⟨u, b⟩, bs⟩ <;> simp [subFields]

/-- Types `subV` compares by equality. -/
def VTy.atom : VTy → Prop
  | .tag _ | .var _ | .mu _ _ | .cap _ => True
  | _ => False

/-- One unfolding of `subV`, in every case at once. -/
theorem subV_iff (a b : VTy) : subV a b = true ↔
    a = .bot_v ∨
    (∃ a1 a2, a = .union a1 a2 ∧ subV a1 b = true ∧ subV a2 b = true) ∨
    (a.structural ∧ ∃ b1 b2, b = .union b1 b2 ∧ (subV a b1 = true ∨ subV a b2 = true)) ∨
    (a.structural ∧ b.structural ∧
      ((∃ ss ts, a = .tuple ss ∧ b = .tuple ts ∧ subVs ss ts = true) ∨
       (∃ r q, a = .thunk r ∧ b = .thunk q ∧ subC r q = true) ∨
       (a = b ∧ a.atom))) := by
  cases a <;> cases b <;> simp [subV, VTy.structural, VTy.atom, VTy.eqb_iff, inclb_iff, and_assoc]

theorem subC_iff (a b : CTy) : subC a b = true ↔
    a = .bot_c ∨
    (∃ x y, a = .ret x ∧ b = .ret y ∧ subV x y = true) ∨
    (∃ es vs cs r fs ws ds q, a = .fn es vs cs r ∧ b = .fn fs ws ds q ∧ Included es fs ∧
      subVs ws vs = true ∧ subCs ds cs = true ∧ subC r q = true) ∨
    (∃ fs gs, a = .bundle fs ∧ b = .bundle gs ∧ subFields fs gs = true) ∨
    (∃ r cs ds, a = .handler r cs ∧ b = .handler r ds ∧ cs.Perm ds) := by
  cases a <;> cases b <;> simp [subC, CTy.eqb_iff, effInclb_iff, and_assoc]
  case handler.handler r cs q ds =>
    simp only [VTy.eqb_iff, List.isPerm_iff]
    constructor
    · rintro ⟨rfl, h⟩; exact ⟨rfl, h⟩
    · rintro ⟨rfl, h⟩; exact ⟨rfl, h⟩

/-! Soundness: the algorithm accepts only declarative subtypes. -/

theorem sub_sound_all : ∀ n,
    (∀ a b : VTy, a.size + b.size ≤ n → subV a b = true → SubV a b) ∧
    (∀ as bs : List VTy, VTys.size as + VTys.size bs ≤ n → subVs as bs = true → SubVs as bs) ∧
    (∀ a b : CTy, a.size + b.size ≤ n → subC a b = true → SubC a b) ∧
    (∀ as bs : List CTy, CTys.size as + CTys.size bs ≤ n → subCs as bs = true → SubCs as bs) ∧
    (∀ as bs : List (String × CTy), TypeFields.size as + TypeFields.size bs ≤ n →
      subFields as bs = true → SubFields as bs) := by
  intro n
  induction n with
  | zero =>
    refine ⟨fun a b h => ?_, fun as bs h => ?_, fun a b h => ?_, fun as bs h => ?_, fun as bs h => ?_⟩
    · have := a.size_pos; omega
    · cases as <;> simp [VTys.size] at h
    · have := a.size_pos; omega
    · cases as <;> simp [CTys.size] at h
    · cases as <;> simp [TypeFields.size] at h
  | succ n ih =>
    obtain ⟨ihV, ihVs, ihC, ihCs, ihF⟩ := ih
    refine ⟨fun a b hn h => ?_, fun as bs hn h => ?_, fun a b hn h => ?_, fun as bs hn h => ?_,
      fun as bs hn h => ?_⟩
    · rcases (subV_iff a b).mp h with rfl | ⟨a1, a2, rfl, h1, h2⟩ | ⟨_, b1, b2, rfl, h1 | h1⟩ |
        ⟨_, _, ⟨ss, ts, rfl, rfl, h1⟩ | ⟨r, q, rfl, rfl, h1⟩ | ⟨rfl, _⟩⟩
      · exact .bot_v
      · simp only [VTy.size] at hn
        exact .unionElim (ihV _ _ (by omega) h1) (ihV _ _ (by omega) h2)
      · simp only [VTy.size] at hn
        exact .trans (ihV _ _ (by omega) h1) .unionLeft
      · simp only [VTy.size] at hn
        exact .trans (ihV _ _ (by omega) h1) .unionRight
      · simp only [VTy.size] at hn
        exact .tuple (ihVs _ _ (by omega) h1)
      · simp only [VTy.size] at hn
        exact .thunk (ihC _ _ (by omega) h1)
      · exact .refl
    · rw [subVs_eq] at h
      rcases as with _ | ⟨a, as⟩ <;> rcases bs with _ | ⟨b, bs⟩ <;> simp at h
      · exact .nil
      · simp only [VTys.size] at hn
        exact .cons (ihV _ _ (by omega) h.1) (ihVs _ _ (by omega) h.2)
    · rcases (subC_iff a b).mp h with rfl | ⟨x, y, rfl, rfl, h1⟩ |
        ⟨es, vs, cs, r, fs, ws, ds, q, rfl, rfl, he, h1, h2, h3⟩ | ⟨fs, gs, rfl, rfl, h1⟩ | ⟨_, _, _, rfl, rfl, hp⟩
      · exact .bot_c
      · simp only [CTy.size] at hn
        exact .ret (ihV _ _ (by omega) h1)
      · simp only [CTy.size] at hn
        exact .fn he (ihVs _ _ (by omega) h1) (ihCs _ _ (by omega) h2) (ihC _ _ (by omega) h3)
      · simp only [CTy.size] at hn
        exact .bundle (ihF _ _ (by omega) h1)
      · exact .handler hp
    · rw [subCs_eq] at h
      rcases as with _ | ⟨a, as⟩ <;> rcases bs with _ | ⟨b, bs⟩ <;> simp at h
      · exact .nil
      · simp only [CTys.size] at hn
        exact .cons (ihC _ _ (by omega) h.1) (ihCs _ _ (by omega) h.2)
    · rw [subFields_eq] at h
      rcases as with _ | ⟨⟨t, a⟩, as⟩ <;> rcases bs with _ | ⟨⟨u, b⟩, bs⟩ <;> simp at h
      · exact .nil
      · obtain ⟨⟨rfl, h1⟩, h2⟩ := h
        simp only [TypeFields.size] at hn
        exact .cons (ihC _ _ (by omega) h1) (ihF _ _ (by omega) h2)

theorem subV_sound (h : subV a b = true) : SubV a b := (sub_sound_all _).1 a b (Nat.le_refl _) h
theorem subC_sound (h : subC a b = true) : SubC a b := (sub_sound_all _).2.2.1 a b (Nat.le_refl _) h

/-! Completeness: every declarative subtype is accepted. -/

theorem subV_union_left : ∀ (a b1 b2 : VTy), subV a b1 = true → subV a (.union b1 b2) = true
  | .bot_v, _, _, _ => subV_bot_v _
  | .union a1 a2, b1, b2, h => by
    rw [subV_union, Bool.and_eq_true] at h ⊢
    exact ⟨subV_union_left a1 b1 b2 h.1, subV_union_left a2 b1 b2 h.2⟩
  | .tag _, _, _, h | .tuple _, _, _, h | .var _, _, _, h | .mu _ _, _, _, h | .thunk _, _, _, h
  | .cap _, _, _, h => by simp [subV, h]

theorem subV_union_right : ∀ (a b1 b2 : VTy), subV a b2 = true → subV a (.union b1 b2) = true
  | .bot_v, _, _, _ => subV_bot_v _
  | .union a1 a2, b1, b2, h => by
    rw [subV_union, Bool.and_eq_true] at h ⊢
    exact ⟨subV_union_right a1 b1 b2 h.1, subV_union_right a2 b1 b2 h.2⟩
  | .tag _, _, _, h | .tuple _, _, _, h | .var _, _, _, h | .mu _ _, _, _, h | .thunk _, _, _, h
  | .cap _, _, _, h => by simp [subV, h]

theorem sub_refl_all : ∀ n,
    (∀ a : VTy, a.size ≤ n → subV a a = true) ∧
    (∀ as : List VTy, VTys.size as ≤ n → subVs as as = true) ∧
    (∀ a : CTy, a.size ≤ n → subC a a = true) ∧
    (∀ as : List CTy, CTys.size as ≤ n → subCs as as = true) ∧
    (∀ as : List (String × CTy), TypeFields.size as ≤ n → subFields as as = true) := by
  intro n
  induction n with
  | zero =>
    refine ⟨fun a h => ?_, fun as h => ?_, fun a h => ?_, fun as h => ?_, fun as h => ?_⟩
    · have := a.size_pos; omega
    · cases as <;> simp [VTys.size] at h
    · have := a.size_pos; omega
    · cases as <;> simp [CTys.size] at h
    · cases as <;> simp [TypeFields.size] at h
  | succ n ih =>
    obtain ⟨ihV, ihVs, ihC, ihCs, ihF⟩ := ih
    refine ⟨fun a hn => ?_, fun as hn => ?_, fun a hn => ?_, fun as hn => ?_, fun as hn => ?_⟩
    · cases a with
      | union a1 a2 =>
        simp only [VTy.size] at hn
        rw [subV_union, Bool.and_eq_true]
        exact ⟨subV_union_left _ _ _ (ihV _ (by omega)), subV_union_right _ _ _ (ihV _ (by omega))⟩
      | bot_v => exact subV_bot_v _
      | tuple ts =>
        simp only [VTy.size] at hn
        simp only [subV]; exact ihVs _ (by omega)
      | thunk r =>
        simp only [VTy.size] at hn
        simp [subV, ihC r (by omega)]
      | tag | var | mu | cap => simp [subV, VTy.eqb_iff]
    · rw [subVs_eq]
      rcases as with _ | ⟨a, as⟩
      · rfl
      · simp only [VTys.size] at hn; simp [ihV a (by omega), ihVs as (by omega)]
    · cases a with
      | ret t => simp only [CTy.size] at hn; rw [subC_eq]; exact ihV _ (by omega)
      | fn es vs cs r =>
        simp only [CTy.size] at hn; rw [subC_eq]
        simp [effInclb_iff, Included, ihVs vs (by omega), ihCs cs (by omega), ihC r (by omega)]
      | bundle fs => simp only [CTy.size] at hn; rw [subC_eq]; exact ihF _ (by omega)
      | handler r cs => rw [subC_eq]; simp [VTy.eqb_iff, List.isPerm_iff]
      | bot_c => rw [subC_eq]
    · rw [subCs_eq]
      rcases as with _ | ⟨a, as⟩
      · rfl
      · simp only [CTys.size] at hn; simp [ihC a (by omega), ihCs as (by omega)]
    · rw [subFields_eq]
      rcases as with _ | ⟨⟨t, a⟩, as⟩
      · rfl
      · simp only [TypeFields.size] at hn; simp [ihC a (by omega), ihF as (by omega)]

theorem subV_refl (a : VTy) : subV a a = true := (sub_refl_all _).1 a (Nat.le_refl _)
theorem subC_refl (a : CTy) : subC a a = true := (sub_refl_all _).2.2.1 a (Nat.le_refl _)

theorem sub_trans_all : ∀ n,
    (∀ a b c : VTy, a.size + b.size + c.size ≤ n → subV a b = true → subV b c = true → subV a c = true) ∧
    (∀ as bs cs : List VTy, VTys.size as + VTys.size bs + VTys.size cs ≤ n →
      subVs as bs = true → subVs bs cs = true → subVs as cs = true) ∧
    (∀ a b c : CTy, a.size + b.size + c.size ≤ n → subC a b = true → subC b c = true → subC a c = true) ∧
    (∀ as bs cs : List CTy, CTys.size as + CTys.size bs + CTys.size cs ≤ n →
      subCs as bs = true → subCs bs cs = true → subCs as cs = true) ∧
    (∀ as bs cs : List (String × CTy), TypeFields.size as + TypeFields.size bs + TypeFields.size cs ≤ n →
      subFields as bs = true → subFields bs cs = true → subFields as cs = true) := by
  intro n
  induction n with
  | zero =>
    refine ⟨fun a _ _ h => ?_, fun as _ _ h => ?_, fun a _ _ h => ?_, fun as _ _ h => ?_, fun as _ _ h => ?_⟩
    · have := a.size_pos; omega
    · cases as <;> simp [VTys.size] at h
    · have := a.size_pos; omega
    · cases as <;> simp [CTys.size] at h
    · cases as <;> simp [TypeFields.size] at h
  | succ n ih =>
    obtain ⟨ihV, ihVs, ihC, ihCs, ihF⟩ := ih
    refine ⟨fun a b c hn hab hbc => ?_, fun as bs cs hn hab hbc => ?_, fun a b c hn hab hbc => ?_,
      fun as bs cs hn hab hbc => ?_, fun as bs cs hn hab hbc => ?_⟩
    · rcases (subV_iff a b).mp hab with rfl | ⟨a1, a2, rfl, h1, h2⟩ | ⟨ha, b1, b2, rfl, h1 | h1⟩ |
        ⟨ha, hb, hab'⟩
      · exact subV_bot_v _
      · simp only [VTy.size] at hn
        rw [subV_union, Bool.and_eq_true]
        exact ⟨ihV _ _ _ (by omega) h1 hbc, ihV _ _ _ (by omega) h2 hbc⟩
      · rw [subV_union, Bool.and_eq_true] at hbc
        simp only [VTy.size] at hn
        exact ihV _ _ _ (by omega) h1 hbc.1
      · rw [subV_union, Bool.and_eq_true] at hbc
        simp only [VTy.size] at hn
        exact ihV _ _ _ (by omega) h1 hbc.2
      · rcases (subV_iff b c).mp hbc with rfl | ⟨_, _, rfl, _, _⟩ | ⟨_, c1, c2, rfl, h1 | h1⟩ |
          ⟨_, hc, hbc'⟩
        · simp [VTy.structural] at hb
        · simp [VTy.structural] at hb
        · simp only [VTy.size] at hn
          exact subV_union_left _ _ _ (ihV _ _ _ (by omega) hab h1)
        · simp only [VTy.size] at hn
          exact subV_union_right _ _ _ (ihV _ _ _ (by omega) hab h1)
        · rcases hab' with ⟨ss, ts, rfl, rfl, h1⟩ | ⟨r, q, rfl, rfl, h1⟩ | ⟨rfl, hat⟩
          · rcases hbc' with ⟨_, us, he, rfl, h2⟩ | ⟨_, _, he, _⟩ | ⟨rfl, _⟩
            · cases he
              simp only [VTy.size] at hn
              simp only [subV]; exact ihVs _ _ _ (by omega) h1 h2
            · cases he
            · simpa [subV] using h1
          · rcases hbc' with ⟨_, _, he, _⟩ | ⟨_, q', he, rfl, h2⟩ | ⟨rfl, _⟩
            · cases he
            · cases he
              simp only [VTy.size] at hn
              simp only [subV]
              exact ihC _ _ _ (by omega) h1 h2
            · simpa [subV] using h1
          · exact hbc
    · rw [subVs_eq] at hab hbc ⊢
      rcases as with _ | ⟨a, as⟩ <;> rcases bs with _ | ⟨b, bs⟩ <;> rcases cs with _ | ⟨c, cs⟩ <;>
        simp at hab hbc ⊢
      simp only [VTys.size] at hn
      exact ⟨ihV _ _ _ (by omega) hab.1 hbc.1, ihVs _ _ _ (by omega) hab.2 hbc.2⟩
    · rcases (subC_iff a b).mp hab with rfl | ⟨x, y, rfl, rfl, h1⟩ |
        ⟨es, vs, cs, r, fs, ws, ds, q, rfl, rfl, he, h1, h2, h3⟩ | ⟨fs, gs, rfl, rfl, h1⟩ | ⟨r, cs, ds, rfl, rfl, hp⟩
      · rw [subC_eq]
      · rcases (subC_iff _ c).mp hbc with he0 | ⟨_, z, he, rfl, h2⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
          ⟨_, _, he, _⟩ | ⟨_, _, _, he, _⟩
        · cases he0
        · cases he
          simp only [CTy.size] at hn
          rw [subC_eq]; exact ihV _ _ _ (by omega) h1 h2
        · cases he
        · cases he
        · cases he
      · rcases (subC_iff _ c).mp hbc with he0 | ⟨_, _, he, _⟩ |
          ⟨_, _, _, _, gs, us, ks, t, he, rfl, he2, h4, h5, h6⟩ | ⟨_, _, he, _⟩ | ⟨_, _, _, he, _⟩
        · cases he0
        · cases he
        · cases he
          simp only [CTy.size] at hn
          rw [subC_eq]
          simp only [Bool.and_eq_true, effInclb_iff]
          exact ⟨⟨⟨fun x hx => he2 x (he x hx), ihVs _ _ _ (by omega) h4 h1⟩,
            ihCs _ _ _ (by omega) h5 h2⟩, ihC _ _ _ (by omega) h3 h6⟩
        · cases he
        · cases he
      · rcases (subC_iff _ c).mp hbc with he0 | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
          ⟨_, hs, he, rfl, h2⟩ | ⟨_, _, _, he, _⟩
        · cases he0
        · cases he
        · cases he
        · cases he
          simp only [CTy.size] at hn
          rw [subC_eq]; exact ihF _ _ _ (by omega) h1 h2
        · cases he
      · rcases (subC_iff _ c).mp hbc with he0 | ⟨_, _, he, _⟩ | ⟨_, _, _, _, _, _, _, _, he, _⟩ |
          ⟨_, _, he, _⟩ | ⟨_, _, es, he, rfl, hp'⟩
        · cases he0
        · cases he
        · cases he
        · cases he
        · cases he
          rw [subC_eq]; simp [VTy.eqb_iff, List.isPerm_iff, hp.trans hp']
    · rw [subCs_eq] at hab hbc ⊢
      rcases as with _ | ⟨a, as⟩ <;> rcases bs with _ | ⟨b, bs⟩ <;> rcases cs with _ | ⟨c, cs⟩ <;>
        simp at hab hbc ⊢
      simp only [CTys.size] at hn
      exact ⟨ihC _ _ _ (by omega) hab.1 hbc.1, ihCs _ _ _ (by omega) hab.2 hbc.2⟩
    · rw [subFields_eq] at hab hbc ⊢
      rcases as with _ | ⟨⟨t, a⟩, as⟩ <;> rcases bs with _ | ⟨⟨u, b⟩, bs⟩ <;>
        rcases cs with _ | ⟨⟨w, c⟩, cs⟩ <;> simp at hab hbc ⊢
      obtain ⟨⟨rfl, h1⟩, h2⟩ := hab
      obtain ⟨⟨rfl, h3⟩, h4⟩ := hbc
      simp only [TypeFields.size] at hn
      exact ⟨⟨rfl, ihC _ _ _ (by omega) h1 h3⟩, ihF _ _ _ (by omega) h2 h4⟩

theorem subV_trans (h1 : subV a b = true) (h2 : subV b c = true) : subV a c = true :=
  (sub_trans_all _).1 a b c (Nat.le_refl _) h1 h2
theorem subC_trans (h1 : subC a b = true) (h2 : subC b c = true) : subC a c = true :=
  (sub_trans_all _).2.2.1 a b c (Nat.le_refl _) h1 h2

theorem sub_complete_all :
    (∀ a b, SubV a b → subV a b = true) ∧ (∀ a b, SubC a b → subC a b = true) := by
  have key := fun {a b : VTy} (h : SubV a b) => SubV.rec
    (motive_1 := fun a b _ => subV a b = true)
    (motive_2 := fun a b _ => subC a b = true)
    (motive_3 := fun as bs _ => subVs as bs = true)
    (motive_4 := fun as bs _ => subCs as bs = true)
    (motive_5 := fun as bs _ => subFields as bs = true)
    (fun {_} => subV_refl _) (fun _ _ ih1 ih2 => subV_trans ih1 ih2) (fun {_} => subV_bot_v _)
    (fun {_ _} => subV_union_left _ _ _ (subV_refl _)) (fun {_ _} => subV_union_right _ _ _ (subV_refl _))
    (fun _ _ ih1 ih2 => by rw [subV_union, ih1, ih2]; rfl)
    (fun _ ih => by simp only [subV]; exact ih)
    (fun _ ih => by simp [subV, ih])
    (fun {_} => subC_refl _) (fun _ _ ih1 ih2 => subC_trans ih1 ih2)
    (fun _ ih => by rw [subC_eq]; exact ih)
    (fun he _ _ _ ih1 ih2 ih3 => by rw [subC_eq]; simp [effInclb_iff, he, ih1, ih2, ih3])
    (fun _ ih => by rw [subC_eq]; exact ih)
    (fun hp => by rw [subC_eq]; simp [VTy.eqb_iff, List.isPerm_iff, hp])
    (fun {_} => by rw [subC_eq])
    (by simp [subVs]) (fun _ _ ih1 ih2 => by rw [subVs_eq]; simp [ih1, ih2])
    (by simp [subCs]) (fun _ _ ih1 ih2 => by rw [subCs_eq]; simp [ih1, ih2])
    (by simp [subFields]) (fun _ _ ih1 ih2 => by rw [subFields_eq]; simp [ih1, ih2]) h
  refine ⟨fun a b h => key h, fun a b h => ?_⟩
  exact SubC.rec
    (motive_1 := fun a b _ => subV a b = true)
    (motive_2 := fun a b _ => subC a b = true)
    (motive_3 := fun as bs _ => subVs as bs = true)
    (motive_4 := fun as bs _ => subCs as bs = true)
    (motive_5 := fun as bs _ => subFields as bs = true)
    (fun {_} => subV_refl _) (fun _ _ ih1 ih2 => subV_trans ih1 ih2) (fun {_} => subV_bot_v _)
    (fun {_ _} => subV_union_left _ _ _ (subV_refl _)) (fun {_ _} => subV_union_right _ _ _ (subV_refl _))
    (fun _ _ ih1 ih2 => by rw [subV_union, ih1, ih2]; rfl)
    (fun _ ih => by simp only [subV]; exact ih)
    (fun _ ih => by simp [subV, ih])
    (fun {_} => subC_refl _) (fun _ _ ih1 ih2 => subC_trans ih1 ih2)
    (fun _ ih => by rw [subC_eq]; exact ih)
    (fun he _ _ _ ih1 ih2 ih3 => by rw [subC_eq]; simp [effInclb_iff, he, ih1, ih2, ih3])
    (fun _ ih => by rw [subC_eq]; exact ih)
    (fun hp => by rw [subC_eq]; simp [VTy.eqb_iff, List.isPerm_iff, hp])
    (fun {_} => by rw [subC_eq])
    (by simp [subVs]) (fun _ _ ih1 ih2 => by rw [subVs_eq]; simp [ih1, ih2])
    (by simp [subCs]) (fun _ _ ih1 ih2 => by rw [subCs_eq]; simp [ih1, ih2])
    (by simp [subFields]) (fun _ _ ih1 ih2 => by rw [subFields_eq]; simp [ih1, ih2]) h

theorem subV_complete (h : SubV a b) : subV a b = true := sub_complete_all.1 a b h
theorem subC_complete (h : SubC a b) : subC a b = true := sub_complete_all.2 a b h

/-- `subV` decides value subtyping. -/
theorem subV_iff_SubV : subV a b = true ↔ SubV a b := ⟨subV_sound, subV_complete⟩
/-- `subC` decides computation subtyping. -/
theorem subC_iff_SubC : subC a b = true ↔ SubC a b := ⟨subC_sound, subC_complete⟩

instance : Decidable (SubV a b) := decidable_of_iff _ subV_iff_SubV
instance : Decidable (SubC a b) := decidable_of_iff _ subC_iff_SubC

end Lumo.Soundness.Unified
