import Lumo.Soundness.UnifiedFocus

set_option linter.unusedSimpArgs false

/-! Value facts for preservation: thunk inversion, value evaluation, and the types
of pattern captures. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- The larger side of a value subtype that a thunk can reach. -/
def ThunkBound (r : CTy) : VTy → Prop
  | .bot_v => True
  | .union a b => ThunkBound r a ∧ ThunkBound r b
  | .thunk q => SubC q r
  | _ => False

theorem subV_thunkBound (h : SubV a b) : ∀ R, ThunkBound R b → ThunkBound R a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  case refl => exact fun _ h => h
  case trans iha ihb => exact fun R h => iha R (ihb R h)
  case bot_v => exact fun _ _ => trivial
  case unionLeft => exact fun _ h => h.1
  case unionRight => exact fun _ h => h.2
  case unionElim iha ihb => exact fun R h => ⟨iha R h, ihb R h⟩
  case tuple => intro R h; exact h.elim
  case thunk hs _ => intro R h; exact .trans hs h

/- A thunk value was formed at a locality inside the judged one, where its body is typed. -/
theorem thunk_inv (h : ValTy sig s A Γ Δ v T m) :
    ∀ c R, v = .thunk c → ThunkBound R T →
      ∃ q mc m', mc <:+ m ∧ mc <:+ s ∧ SubC q R ∧ CWF mc [] q ∧
        CompTy sig mc (AbortEnv.restrict A mc) Γ Δ (Scope.capabilities mc) c q m' := by
  val_rec (fun s A Γ Δ v T m _ => ∀ c R, v = .thunk c → ThunkBound R T →
      ∃ q mc m', mc <:+ m ∧ mc <:+ s ∧ SubC q R ∧ CWF mc [] q ∧
        CompTy sig mc (AbortEnv.restrict A mc) Γ Δ (Scope.capabilities mc) c q m')
    (fun _ _ _ _ _ _ _ _ _ => True) h
  all_goals try (intros; exact True.intro)
  case vthunk =>
    intros; rename_i hms hw hb _ c R he hk
    cases he
    exact ⟨_, _, _, List.suffix_refl _, hms, hk, hw, hb⟩
  case vsub =>
    intros; rename_i hs _ hmm _ ih c R he hk
    obtain ⟨q, mc, m'', h1, h2, h3, h4, h5⟩ := ih c R he (subV_thunkBound hs R hk)
    exact ⟨q, mc, m'', h1.trans hmm, h2, h3, h4, h5⟩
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

theorem valuesEval_preservation {vs ws : List Val} (h : ValsTy sig s A [] [] vs ts m) (he : ValuesEval vs ws) :
    ValsTy sig s A [] [] ws ts m := by
  induction vs generalizing ws ts m with
  | nil => cases he; exact h
  | cons v vs ih =>
    cases he with
    | cons hv hs => cases h with
      | cons ht hts hm => exact .cons (valueEval_preservation ht hv) (ih hts hs) hm

/- Fields of a tuple value have the projected field types. -/
theorem subV_field (h : SubV a b) : ∀ i, SubV (a.field i) (b.field i) := by
  refine SubV.rec
    (motive_1 := fun a b _ => ∀ i, SubV (a.field i) (b.field i))
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun as bs _ => ∀ i : Nat, SubV ((as[i]?).getD .bot_v) ((bs[i]?).getD .bot_v))
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; exact True.intro)
  · intro t i; exact .refl
  · intro a b c _ _ iha ihb i; exact .trans (iha i) (ihb i)
  · intro t i; exact .bot_v
  · intro a b i; exact .unionLeft
  · intro a b i; exact .unionRight
  · intro a b t _ _ iha ihb i; exact .unionElim (iha i) (ihb i)
  · intro ss ts _ ih i; exact ih i
  · intro _ _ _ _ i; exact .refl
  · intro i; exact .refl
  · intro a b as bs ha _ _ ihs i
    cases i with
    | zero => exact ha
    | succ i => exact ihs i

theorem VWFs.mem : VWFs s B ts → t ∈ ts → VWF s B t
  | .nil, hm => by cases hm
  | .cons ht hs, hm => by
    rcases List.mem_cons.mp hm with rfl | hm
    · exact ht
    · exact VWFs.mem hs hm

theorem VWF.field : ∀ {t : VTy}, VWF s [] t → ∀ i, VWF s [] (t.field i)
  | .tuple ts, .tuple hs, i => by
    simp only [VTy.field]
    cases hi : ts[i]? with
    | none => exact .bot_v
    | some t => exact VWFs.mem hs (List.mem_of_getElem? hi)
  | .union a b, .union ha hb, i => .union (VWF.field ha i) (VWF.field hb i)
  | .tag _, _, _ | .bot_v, _, _ | .var _, _, _ | .mu _ _, _, _ | .thunk _, _, _ | .cap _, _, _ => .bot_v

theorem ValsTy.get_val (h : ValsTy sig s A Γ Δ vs ts m) :
    ∀ (i : Nat) (w : Val), vs[i]? = some w →
      ∃ t m', ts[i]? = some t ∧ ValTy sig s A Γ Δ w t m' ∧ m' <:+ m := by
  induction vs generalizing ts m with
  | nil => intro i w hw; simp at hw
  | cons v vs ih =>
    cases h with
    | cons hv hs hm =>
      intro i w hw
      cases i with
      | zero => cases hw; exact ⟨_, _, rfl, hv, List.suffix_refl _⟩
      | succ i =>
        obtain ⟨t, m', h1, h2, h3⟩ := ih hs i w hw
        exact ⟨t, m', h1, h2, h3.trans hm⟩

/- Each field of a tuple value has the projected field type at the tuple's locality. -/
theorem tuple_field (h : ValTy sig s A Γ Δ v T m) :
    ∀ vs, v = .tuple vs → ∀ i w, vs[i]? = some w → ValTy sig s A Γ Δ w (T.field i) m := by
  val_rec (fun s A Γ Δ v T m _ =>
      ∀ vs, v = .tuple vs → ∀ i w, vs[i]? = some w → ValTy sig s A Γ Δ w (T.field i) m)
    (fun _ _ _ _ _ _ _ _ _ => True) h
  all_goals try (intros; exact True.intro)
  case vtuple =>
    intros; rename_i hv _ vs he i w hw
    cases he
    obtain ⟨t, m', ht, hty, hm'⟩ := hv.get_val i w hw
    simp only [VTy.field, ht, Option.getD_some]
    exact .sub hty .refl (VWF.suffix hm' hty.regular) hm' hv.locality
  case vsub =>
    intros; rename_i hs hw hmm hm' ih vs he i w hwi
    exact .sub (ih vs he i w hwi) (subV_field hs i) (VWF.field hw i) hmm hm'
  all_goals intros; simp_all

/- Appending two lists whose localities fit `k` inside the scope. -/
theorem ValsTy.append (hk : k <:+ s) (h : ValsTy sig s A Γ Δ vs ts m₁) (h₁ : m₁ <:+ k)
    (h' : ValsTy sig s A Γ Δ ws us m₂) (h₂ : m₂ <:+ k) :
    ∃ m, ValsTy sig s A Γ Δ (vs ++ ws) (ts ++ us) m ∧ m <:+ k := by
  induction vs generalizing ts m₁ with
  | nil => cases h; exact ⟨_, h', h₂⟩
  | cons v vs ih =>
    cases h with
    | cons hv hs hm =>
      obtain ⟨m', h3, h4⟩ := ih hs (hm.trans h₁)
      exact ⟨k, .cons (.sub hv .refl (VWF.suffix h₁ hv.regular) h₁ hk) h3 h4, List.suffix_refl _⟩

theorem Vals.frameFree_append {vs ws : List Val} (h : Vals.FrameFree vs) (h' : Vals.FrameFree ws) :
    Vals.FrameFree (vs ++ ws) := by
  induction vs with
  | nil => exact h'
  | cons v vs ih => exact ⟨h.1, ih h.2⟩

/- Pattern captures are values inside the scrutinee's locality. -/
mutual
theorem matches_typed : Matches p w caps → ∀ {t}, ValTy sig s A Γ Δ w t m →
    ∃ mc, ValsTy sig s A Γ Δ caps (patternBindings p t) mc ∧ mc <:+ m
  | .tag, _, _ => ⟨_, .nil, List.nil_suffix⟩
  | .capture, _, h => ⟨_, .cons h .nil List.nil_suffix, List.suffix_refl _⟩
  | .tuple hm, _, h => fields_typed hm 0 h.locality (fun j w hw => by
      simpa using tuple_field h _ rfl j w hw)
theorem fields_typed : MatchFields ps vs caps → ∀ {t} (i : Nat), m <:+ s →
    (∀ j w, vs[j]? = some w → ValTy sig s A Γ Δ w (t.field (i + j)) m) →
    ∃ mc, ValsTy sig s A Γ Δ caps (patternFields ps t i) mc ∧ mc <:+ m
  | .nil, _, _, _, _ => ⟨_, .nil, List.nil_suffix⟩
  | .cons hm hms, _, i, hs, h => by
    obtain ⟨m1, h1, h1'⟩ := matches_typed hm (by simpa using h 0 _ rfl)
    obtain ⟨m2, h2, h2'⟩ := fields_typed hms (i + 1) hs (by
      intro j w hw
      have := h (j + 1) w hw
      rwa [show i + (j + 1) = i + 1 + j by omega] at this)
    exact ValsTy.append hs h1 h1' h2 h2'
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
