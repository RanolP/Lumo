import Lumo.Soundness.UnifiedSubst

/-! Type-level facts: a syntax-directed presentation of value shapes. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Included.subst_mono {σ : Nat → Scope} {a b : Scope} (h : Included a b) :
    Included (Scope.subst σ a) (Scope.subst σ b) := Scope.subst_mono h

/- A syntax-directed presentation of `Shape`: subtyping only selects union members. -/
mutual
inductive ShapeS : VTy → Val → Prop where
  | tag : ShapeS (.tag t) (.tag t)
  | tuple : ShapesS ts vs → ShapeS (.tuple ts) (.tuple vs)
  | left : ShapeS a v → ShapeS (.union a b) v
  | right : ShapeS b v → ShapeS (.union a b) v
  | thunk : ShapeS (.thunk r) (.thunk c)
  | cap : ShapeS (.cap ref) (.cap l a c)
  | roll : ShapeS (t.subst x (.mu x t)) v → ShapeS (.mu x t) (.roll y u v)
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
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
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
  · intro r r' hh ih v hv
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

end Lumo.Soundness.Unified
