import Lumo.Soundness.UnifiedSubst

/-! Type-level facts for scope substitution: recursive-type unfolding, fields,
pattern bindings, subtyping and value shapes. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

mutual
theorem VTy.subst_scopeSubst (σ : Nat → Scope) (x : String) (u : VTy) : ∀ t : VTy,
    (t.subst x u).scopeSubst σ = (t.scopeSubst σ).subst x (u.scopeSubst σ)
  | .tag _ | .never | .cap _ => rfl
  | .var y => by by_cases h : x = y <;> simp [VTy.subst, VTy.scopeSubst, h]
  | .tuple ts => by simp only [VTy.subst, VTy.scopeSubst, VTys.subst_scopeSubst σ x u ts]
  | .union a b => by
    simp only [VTy.subst, VTy.scopeSubst, VTy.subst_scopeSubst σ x u a, VTy.subst_scopeSubst σ x u b]
  | .mu y t => by
    by_cases h : x = y
    · simp [VTy.subst, VTy.scopeSubst, h]
    · simp [VTy.subst, VTy.scopeSubst, h, VTy.subst_scopeSubst σ x u t]
  | .thunk s r => by simp only [VTy.subst, VTy.scopeSubst, CTy.subst_scopeSubst σ x u r]
theorem VTys.subst_scopeSubst (σ : Nat → Scope) (x : String) (u : VTy) : ∀ ts : List VTy,
    VTys.scopeSubst σ (VTys.subst x u ts) = VTys.subst x (u.scopeSubst σ) (VTys.scopeSubst σ ts)
  | [] => rfl
  | t :: ts => by
    simp only [VTys.subst, VTys.scopeSubst, VTy.subst_scopeSubst σ x u t, VTys.subst_scopeSubst σ x u ts]
theorem CTy.subst_scopeSubst (σ : Nat → Scope) (x : String) (u : VTy) : ∀ r : CTy,
    (r.subst x u).scopeSubst σ = (r.scopeSubst σ).subst x (u.scopeSubst σ)
  | .ret t => by simp only [CTy.subst, CTy.scopeSubst, VTy.subst_scopeSubst σ x u t]
  | .fn es vs cs r => by
    simp only [CTy.subst, CTy.scopeSubst, VTys.subst_scopeSubst σ x u vs,
      CTys.subst_scopeSubst σ x u cs, CTy.subst_scopeSubst σ x u r]
  | .bundle fs => by simp only [CTy.subst, CTy.scopeSubst, TypeFields.subst_scopeSubst σ x u fs]
  | .handler r caps => by simp only [CTy.subst, CTy.scopeSubst, VTy.subst_scopeSubst σ x u r]
theorem CTys.subst_scopeSubst (σ : Nat → Scope) (x : String) (u : VTy) : ∀ rs : List CTy,
    CTys.scopeSubst σ (CTys.subst x u rs) = CTys.subst x (u.scopeSubst σ) (CTys.scopeSubst σ rs)
  | [] => rfl
  | r :: rs => by
    simp only [CTys.subst, CTys.scopeSubst, CTy.subst_scopeSubst σ x u r, CTys.subst_scopeSubst σ x u rs]
theorem TypeFields.subst_scopeSubst (σ : Nat → Scope) (x : String) (u : VTy) :
    ∀ fs : List (String × CTy), TypeFields.scopeSubst σ (TypeFields.subst x u fs) =
      TypeFields.subst x (u.scopeSubst σ) (TypeFields.scopeSubst σ fs)
  | [] => rfl
  | (t, r) :: fs => by
    simp only [TypeFields.subst, TypeFields.scopeSubst, CTy.subst_scopeSubst σ x u r,
      TypeFields.subst_scopeSubst σ x u fs]
end

theorem VTys.scopeSubst_eq_map (σ : Nat → Scope) (ts : List VTy) :
    VTys.scopeSubst σ ts = ts.map (VTy.scopeSubst σ) := by
  induction ts with
  | nil => rfl
  | cons t ts ih => simp [VTys.scopeSubst, ih]

theorem CTys.scopeSubst_eq_map (σ : Nat → Scope) (rs : List CTy) :
    CTys.scopeSubst σ rs = rs.map (CTy.scopeSubst σ) := by
  induction rs with
  | nil => rfl
  | cons r rs ih => simp [CTys.scopeSubst, ih]

theorem TypeFields.scopeSubst_eq_map (σ : Nat → Scope) (fs : List (String × CTy)) :
    TypeFields.scopeSubst σ fs = fs.map fun (t, r) => (t, r.scopeSubst σ) := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, r⟩ := f; simp [TypeFields.scopeSubst, ih]

theorem CTy.effects_scopeSubst (σ : Nat → Scope) (r : CTy) : (r.scopeSubst σ).effects = r.effects := by
  cases r <;> rfl

theorem VTy.field_scopeSubst (σ : Nat → Scope) : ∀ (t : VTy) (i : Nat),
    (t.scopeSubst σ).field i = (t.field i).scopeSubst σ
  | .tuple ts, i => by
    simp only [VTy.scopeSubst, VTy.field, VTys.scopeSubst_eq_map, List.getElem?_map]
    cases ts[i]? <;> rfl
  | .union a b, i => by
    simp only [VTy.scopeSubst, VTy.field, VTy.field_scopeSubst σ a, VTy.field_scopeSubst σ b]
  | .tag _, _ | .never, _ | .var _, _ | .mu _ _, _ | .thunk _ _, _ | .cap _, _ => rfl

mutual
theorem patternBindings_scopeSubst (σ : Nat → Scope) : ∀ (p : Pat) (t : VTy),
    patternBindings p (t.scopeSubst σ) = (patternBindings p t).map (VTy.scopeSubst σ)
  | .tag _, _ => rfl
  | .capture, _ => rfl
  | .tuple ps, t => patternFields_scopeSubst σ ps t 0
theorem patternFields_scopeSubst (σ : Nat → Scope) : ∀ (ps : List Pat) (t : VTy) (i : Nat),
    patternFields ps (t.scopeSubst σ) i = (patternFields ps t i).map (VTy.scopeSubst σ)
  | [], _, _ => rfl
  | p :: ps, t, i => by
    simp only [patternFields, VTy.field_scopeSubst, patternBindings_scopeSubst σ p,
      patternFields_scopeSubst σ ps t (i + 1), List.map_append]
end

theorem Included.subst_mono {σ : Nat → Scope} {a b : Scope} (h : Included a b) :
    Included (Scope.subst σ a) (Scope.subst σ b) := Scope.subst_mono h

mutual
theorem SubV.scopeSubst (σ : Nat → Scope) : SubV a b → SubV (a.scopeSubst σ) (b.scopeSubst σ)
  | .refl => .refl
  | .trans h h' => .trans (SubV.scopeSubst σ h) (SubV.scopeSubst σ h')
  | .never => .never
  | .unionLeft => .unionLeft
  | .unionRight => .unionRight
  | .unionElim h h' => .unionElim (SubV.scopeSubst σ h) (SubV.scopeSubst σ h')
  | .tuple h => .tuple (SubVs.scopeSubst σ h)
  | .thunk hi h => .thunk (Scope.subst_mono hi) (SubC.scopeSubst σ h)
theorem SubC.scopeSubst (σ : Nat → Scope) : SubC a b → SubC (a.scopeSubst σ) (b.scopeSubst σ)
  | .refl => .refl
  | .trans h h' => .trans (SubC.scopeSubst σ h) (SubC.scopeSubst σ h')
  | .ret h => .ret (SubV.scopeSubst σ h)
  | .fn he hv hc hr => .fn he (SubVs.scopeSubst σ hv) (SubCs.scopeSubst σ hc) (SubC.scopeSubst σ hr)
  | .bundle h => .bundle (SubFields.scopeSubst σ h)
  | .handler h => .handler h
theorem SubVs.scopeSubst (σ : Nat → Scope) :
    SubVs as bs → SubVs (VTys.scopeSubst σ as) (VTys.scopeSubst σ bs)
  | .nil => .nil
  | .cons h hs => .cons (SubV.scopeSubst σ h) (SubVs.scopeSubst σ hs)
theorem SubCs.scopeSubst (σ : Nat → Scope) :
    SubCs as bs → SubCs (CTys.scopeSubst σ as) (CTys.scopeSubst σ bs)
  | .nil => .nil
  | .cons h hs => .cons (SubC.scopeSubst σ h) (SubCs.scopeSubst σ hs)
theorem SubFields.scopeSubst (σ : Nat → Scope) :
    SubFields as bs → SubFields (TypeFields.scopeSubst σ as) (TypeFields.scopeSubst σ bs)
  | .nil => .nil
  | .cons h hs => .cons (SubC.scopeSubst σ h) (SubFields.scopeSubst σ hs)
end

/- A syntax-directed presentation of `Shape`: subtyping only selects union members. -/
mutual
inductive ShapeS : VTy → Val → Prop where
  | tag : ShapeS (.tag t) (.tag t)
  | tuple : ShapesS ts vs → ShapeS (.tuple ts) (.tuple vs)
  | left : ShapeS a v → ShapeS (.union a b) v
  | right : ShapeS b v → ShapeS (.union a b) v
  | thunk : ShapeS (.thunk captures r) (.thunk c)
  | cap : ShapeS (.cap ref) (.cap l a c)
  | roll : ShapeS (t.subst x (.mu x t)) v → ShapeS (.mu x t) (.roll v)
inductive ShapesS : List VTy → List Val → Prop where
  | nil : ShapesS [] []
  | cons : ShapeS t v → ShapesS ts vs → ShapesS (t :: ts) (v :: vs)
end

theorem shapeS_sub (h : SubV a b) : ∀ v, ShapeS a v → ShapeS b v := by
  refine SubV.rec
    (motive_1 := fun a b _ => ∀ v, ShapeS a v → ShapeS b v)
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun as bs _ => ∀ vs, ShapesS as vs → ShapesS bs vs)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro t v hv; exact hv
  · intro a b c ha hb iha ihb v hv; exact ihb v (iha v hv)
  · intro t v hv; cases hv
  · intro a b v hv; exact .left hv
  · intro a b v hv; exact .right hv
  · intro a t b ha hb iha ihb v hv
    cases hv with
    | left hv => exact iha v hv
    | right hv => exact ihb v hv
  · intro as bs hh ih v hv
    cases hv with
    | tuple ht => exact .tuple (ih _ ht)
  · intro captures captures' r r' hi hh ih v hv
    cases hv; exact .thunk
  · intro vs hv; cases hv; exact .nil
  · intro a b as bs hh ht ihh iht vs hv
    cases hv with
    | cons hv ht => exact .cons (ihh _ hv) (iht _ ht)

theorem shape_shapeS (h : Shape t v) : ShapeS t v := by
  induction h using Shape.rec (motive_2 := fun ts vs _ => ShapesS ts vs)
  case tag => exact .tag
  case tuple hh ih => exact .tuple ih
  case thunk => exact .thunk
  case cap => exact .cap
  case roll hh ih => exact .roll ih
  case sub hh hs ih => exact shapeS_sub hs _ ih
  case nil => exact .nil
  case cons hh ht ihh iht => exact .cons ihh iht

theorem shapeS_shape (h : ShapeS t v) : Shape t v := by
  induction h using ShapeS.rec (motive_2 := fun ts vs _ => Shapes ts vs)
  case tag => exact .tag
  case tuple hh ih => exact .tuple ih
  case left ih => exact .sub ih .unionLeft
  case right ih => exact .sub ih .unionRight
  case thunk => exact .thunk
  case cap => exact .cap
  case roll ih => exact .roll ih
  case nil => exact .nil
  case cons ihh iht => exact .cons ihh iht

theorem shapeS_scopeSubst (σ : Nat → Scope) (h : ShapeS u v) :
    ∀ t, u = t.scopeSubst σ → ShapeS t v := by
  induction h using ShapeS.rec
    (motive_2 := fun us vs _ => ∀ ts, us = VTys.scopeSubst σ ts → ShapesS ts vs)
  case tag => intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; subst ht; exact .tag
  case tuple ih =>
    intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; exact .tuple (ih _ ht)
  case left ih =>
    intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; exact .left (ih _ ht.1)
  case right ih =>
    intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; exact .right (ih _ ht.2)
  case thunk => intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; exact .thunk
  case cap => intro t ht; cases t <;> simp [VTy.scopeSubst] at ht; exact .cap
  case roll x body w hh ih =>
    intro t ht
    cases t <;> simp [VTy.scopeSubst] at ht
    obtain ⟨rfl, rfl⟩ := ht
    refine .roll (ih _ ?_)
    rw [VTy.subst_scopeSubst]; rfl
  case nil ts hts => cases ts <;> simp [VTys.scopeSubst] at hts; exact .nil
  case cons ihh iht ts hts =>
    cases ts <;> simp [VTys.scopeSubst] at hts
    exact .cons (ihh _ hts.1) (iht _ hts.2)

theorem shape_scopeSubst (σ : Nat → Scope) (h : Shape (t.scopeSubst σ) v) : Shape t v :=
  shapeS_shape (shapeS_scopeSubst σ (shape_shapeS h) t rfl)

end Lumo.Soundness.Unified
