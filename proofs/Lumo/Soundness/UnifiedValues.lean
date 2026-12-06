import Lumo.Soundness.UnifiedFocus

set_option linter.unusedSimpArgs false

/-! Value facts for preservation: thunk inversion, value evaluation, and the types
of pattern captures. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def ThunkBound (captures : Scope) (r : CTy) : VTy → Prop
  | .never => True
  | .union a b => ThunkBound captures r a ∧ ThunkBound captures r b
  | .thunk c q => Included c captures ∧ SubC q r
  | _ => False

theorem subV_thunkBound (h : SubV a b) : ∀ K R, ThunkBound K R b → ThunkBound K R a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl => exact fun _ _ h => h
  case trans iha ihb => exact fun K R h => iha K R (ihb K R h)
  case never => exact fun _ _ _ => trivial
  case unionLeft => exact fun _ _ h => h.1
  case unionRight => exact fun _ _ h => h.2
  case unionElim iha ihb => exact fun K R h => ⟨iha K R h, ihb K R h⟩
  case tuple => intro K R h; exact h.elim
  case thunk hi hs _ =>
    intro K R h
    exact ⟨fun x hx => h.1 x (hi x hx), .trans hs h.2⟩

theorem thunk_inv (h : ValTy sig s A Γ Δ v T) :
    ∀ c K R, v = .thunk c → ThunkBound K R T →
      ∃ captures q, Included captures K ∧ SubC q R ∧ Included captures s ∧ CWF captures [] q ∧
        CompTy sig captures (AbortEnv.restrict A captures) Γ Δ (captures.filterMap fun r =>
          match r with | .capability c => some c | _ => none) c q := by
  val_induction h
  all_goals try trivial
  case thunk hi hw hb _ =>
    intro c K R he hk
    cases he
    exact ⟨_, _, hk.1, hk.2, hi, hw, hb⟩
  case sub hv hs _ ih =>
    intro c K R he hk
    exact ih c K R he (subV_thunkBound hs K R hk)
  all_goals intros; simp_all

/- Value evaluation keeps frame freedom and closed typing, pointwise for lists. -/
theorem valueEval_frameFree (h : ValueEval v w) : v.FrameFree → w.FrameFree := by
  induction h using ValueEval.rec (motive_2 := fun vs ws _ => Vals.FrameFree vs → Vals.FrameFree ws)
  all_goals intros
  all_goals simp_all [Val.FrameFree, Vals.FrameFree]

theorem valuesEval_frameFree {vs ws : List Val} (h : ValuesEval vs ws) :
    Vals.FrameFree vs → Vals.FrameFree ws := by
  induction vs generalizing ws with
  | nil => cases h; exact id
  | cons v vs ih => cases h with | cons hv hs => exact fun hf => ⟨valueEval_frameFree hv hf.1, ih hs hf.2⟩

theorem valuesEval_preservation {vs ws : List Val} (h : ValsTy sig s A [] [] vs ts) (he : ValuesEval vs ws) :
    ValsTy sig s A [] [] ws ts := by
  induction vs generalizing ws ts with
  | nil => cases he; exact h
  | cons v vs ih =>
    cases he with
    | cons hv hs => cases h with | cons ht hts => exact .cons (valueEval_preservation ht hv) (ih hts hs)

/- Fields of a tuple value have the projected field types. -/
theorem subV_field (h : SubV a b) : ∀ i, SubV (a.field i) (b.field i) := by
  refine SubV.rec
    (motive_1 := fun a b _ => ∀ i, SubV (a.field i) (b.field i))
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun as bs _ => ∀ i : Nat, SubV ((as[i]?).getD .never) ((bs[i]?).getD .never))
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro t i; exact .refl
  · intro a b c _ _ iha ihb i; exact .trans (iha i) (ihb i)
  · intro t i; exact .never
  · intro a b i; exact .unionLeft
  · intro a b i; exact .unionRight
  · intro a b t _ _ iha ihb i; exact .unionElim (iha i) (ihb i)
  · intro ss ts _ ih i; exact ih i
  · intro _ _ _ _ _ _ _ i; exact .refl
  · intro i; exact .refl
  · intro a b as bs ha _ _ ihs i
    cases i with
    | zero => exact ha
    | succ i => exact ihs i

theorem VWF.field : ∀ {t : VTy}, VWF s [] t → ∀ i, VWF s [] (t.field i)
  | .tuple ts, .tuple hs, i => by
    simp only [VTy.field]
    cases hi : ts[i]? with
    | none => exact .never
    | some t => exact VWFs.mem hs (List.mem_of_getElem? hi)
  | .union a b, .union ha hb, i => .union (VWF.field ha i) (VWF.field hb i)
  | .tag _, _, _ | .never, _, _ | .var _, _, _ | .mu _ _, _, _ | .thunk _ _, _, _ | .cap _, _, _ => .never

theorem ValsTy.get_val (h : ValsTy sig s A Γ Δ vs ts) :
    ∀ (i : Nat) (w : Val), vs[i]? = some w → ∃ t, ts[i]? = some t ∧ ValTy sig s A Γ Δ w t := by
  induction vs generalizing ts with
  | nil => intro i w hw; simp at hw
  | cons v vs ih =>
    cases h with
    | cons hv hs =>
      intro i w hw
      cases i with
      | zero => cases hw; exact ⟨_, rfl, hv⟩
      | succ i => exact ih hs i w hw

theorem tuple_field (h : ValTy sig s A Γ Δ v T) :
    ∀ vs, v = .tuple vs → ∀ i w, vs[i]? = some w → ValTy sig s A Γ Δ w (T.field i) := by
  val_induction h
  all_goals try trivial
  case tuple hv _ =>
    intro vs he i w hw
    cases he
    obtain ⟨t, ht, hty⟩ := hv.get_val i w hw
    simp only [VTy.field, ht, Option.getD_some]
    exact hty
  case sub hv hs hw ih =>
    intro vs he i w hwi
    exact .sub (ih vs he i w hwi) (subV_field hs i) (VWF.field hw i)
  all_goals intros; simp_all

theorem ValsTy.append (h : ValsTy sig s A Γ Δ vs ts) (h' : ValsTy sig s A Γ Δ ws us) :
    ValsTy sig s A Γ Δ (vs ++ ws) (ts ++ us) := by
  induction vs generalizing ts with
  | nil => cases h; exact h'
  | cons v vs ih => cases h with | cons hv hs => exact .cons hv (ih hs)

theorem Vals.frameFree_append {vs ws : List Val} (h : Vals.FrameFree vs) (h' : Vals.FrameFree ws) :
    Vals.FrameFree (vs ++ ws) := by
  induction vs with
  | nil => exact h'
  | cons v vs ih => exact ⟨h.1, ih h.2⟩

mutual
theorem matches_typed : Matches p w caps → ∀ {t}, ValTy sig s A Γ Δ w t →
    ValsTy sig s A Γ Δ caps (patternBindings p t)
  | .tag, _, _ => .nil
  | .capture, _, h => .cons h .nil
  | .tuple hm, _, h => fields_typed hm 0 (fun j w hw => by
      simpa using tuple_field h _ rfl j w hw)
theorem fields_typed : MatchFields ps vs caps → ∀ {t} (i : Nat),
    (∀ j w, vs[j]? = some w → ValTy sig s A Γ Δ w (t.field (i + j))) →
    ValsTy sig s A Γ Δ caps (patternFields ps t i)
  | .nil, _, _, _ => .nil
  | .cons hm hms, _, i, h => by
    refine ValsTy.append (matches_typed hm (by simpa using h 0 _ rfl)) (fields_typed hms (i + 1) ?_)
    intro j w hw
    have := h (j + 1) w hw
    rwa [show i + (j + 1) = i + 1 + j by omega] at this
end

mutual
theorem matches_frameFree : Matches p w caps → w.FrameFree → Vals.FrameFree caps
  | .tag, _ => trivial
  | .capture, h => ⟨h, trivial⟩
  | .tuple hm, h => fields_frameFree hm h
theorem fields_frameFree : MatchFields ps vs caps → Vals.FrameFree vs → Vals.FrameFree caps
  | .nil, _ => trivial
  | .cons hm hms, h => Vals.frameFree_append (matches_frameFree hm h.1) (fields_frameFree hms h.2)
end

end Lumo.Soundness.Unified
